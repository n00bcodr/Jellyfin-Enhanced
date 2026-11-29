using System.Net;
using System.Security.Claims;
using Jellyfin.Data.Events.Users;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.EventHandlers;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Chapters;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Controller.Trickplay;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using SkiaSharp;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class PosterBlurFilterTests
{
    private sealed class ResponseFeature : HttpResponseFeature
    {
        private readonly List<(Func<object,Task> Callback,object State)> callbacks=[];
        public override void OnStarting(Func<object,Task> callback,object state)=>callbacks.Add((callback,state));
        public async Task Start() { foreach(var (callback,state) in callbacks.AsEnumerable().Reverse()) await callback(state); }
    }
    private sealed class Fixture : IDisposable
    {
        public readonly ApiPluginFixture Plugin=new();
        public readonly Guid UserId=Guid.NewGuid();
        public readonly Movie Movie=new(){Id=Guid.NewGuid()};
        // An unwatched episode of a guarded series, for trickplay tiles.
        public readonly Episode Episode=new(){Id=Guid.NewGuid(),SeriesId=Guid.NewGuid(),ParentIndexNumber=1,IndexNumber=2};
        public readonly Mock<ISessionManager> Sessions=new();
        public readonly Mock<ITrickplayManager> Trickplay=new();
        public readonly Mock<ILibraryManager> Library=new();
        public readonly Mock<IUserManager> Users=new();
        public readonly Mock<IUserDataManager> UserData=new();
        public readonly Mock<IChapterManager> Chapters=new();
        public readonly User User=new("test","default","default");
        private readonly List<Guid> extraUsers=[];
        private readonly ILibraryManager? previousLibrary=BaseItem.LibraryManager;
        public readonly SpoilerBlurImageFilter Filter;
        public readonly UserIdentityCache Identities;
        private readonly SpoilerNextUnwatchedService next;
        public Fixture(bool guarded=true)
        {
            Plugin.Plugin.Configuration.SpoilerBlurEnabled=true; Plugin.Plugin.Configuration.SpoilerKeepMoviePosters=false;
            Plugin.Plugin.Configuration.SpoilerBlurMode="blur";
            User.Id=UserId; Users.Setup(u=>u.GetUserById(UserId)).Returns(User);
            Library.Setup(l=>l.GetItemById(Movie.Id)).Returns(Movie);
            UserData.Setup(u=>u.GetUserData(User,Movie)).Returns(new UserItemData{Key="movie",Played=false});
            Library.Setup(l=>l.GetItemById(Episode.Id)).Returns(Episode);
            UserData.Setup(u=>u.GetUserData(User,Episode)).Returns(new UserItemData{Key="episode",Played=false});
            var state=new UserSpoilerBlur(); if(guarded) { state.Movies[Movie.Id.ToString("N")]=new(); state.Series[Episode.SeriesId.ToString("N")]=new(); }
            Plugin.Core.Manager.SaveUserConfiguration(UserId.ToString("N"),"spoilerblur.json",state);
            Sessions.SetupGet(s=>s.Sessions).Returns(Array.Empty<SessionInfo>());
            var markers=new SpoilerIdentityService(Users.Object,Plugin.Core.Logger);
            var identity=new RequestIdentityService(Sessions.Object,Users.Object,markers,Plugin.Core.Logger);
            var resolver=new SpoilerUserResolver(Plugin.Core.Manager,Library.Object,Plugin.Core.Logger,identity);
            next=new SpoilerNextUnwatchedService(Library.Object,Users.Object,UserData.Object,Plugin.Core.Logger);
            Identities=new UserIdentityCache(Users.Object);
            Filter=new SpoilerBlurImageFilter(Library.Object,Users.Object,UserData.Object,Chapters.Object,resolver,new ImageBlurService(Plugin.Core.Logger),next,Identities,Plugin.Core.Logger);
        }
        /// <summary>Saves a guard state for another user, who can then share an IP with the fixture user.</summary>
        public Guid AddUser(UserSpoilerBlur state)
        {
            var id=Guid.NewGuid(); extraUsers.Add(id);
            Users.Setup(u=>u.GetUserById(id)).Returns(new User("other","default","default"){Id=id});
            Plugin.Core.Manager.SaveUserConfiguration(id.ToString("N"),"spoilerblur.json",state); return id;
        }
        /// <summary>Overwrites the fixture user's per-user Spoiler Guard preferences.</summary>
        public void SetPrefs(SpoilerBlurUserPrefs prefs)
        {
            var key=UserId.ToString("N"); var state=Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key,"spoilerblur.json"); state.Prefs=prefs;
            Plugin.Core.Manager.SaveUserConfiguration(key,"spoilerblur.json",state); SpoilerUserResolver.InvalidateUser(key);
        }
        /// <summary>
        /// Adds an unwatched movie that is NOT on the user's Movies list but belongs to a BoxSet the user opted in,
        /// so it is in spoiler scope only through collection membership (BoxSet.LinkedChildren).
        /// </summary>
        public Movie AddCollectionOnlyMovie()
        {
            var movie=new Movie{Id=Guid.NewGuid()};
            var boxSet=new BoxSet{Id=Guid.NewGuid(),LinkedChildren=[new LinkedChild{ItemId=movie.Id}]};
            Library.Setup(l=>l.GetItemById(movie.Id)).Returns(movie);Library.Setup(l=>l.GetItemById(boxSet.Id)).Returns(boxSet);
            // 10.11 resolves linked children one by one through GetItemById; 12 batches them through GetItemList(ItemIds).
            Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[]{movie});
            BaseItem.LibraryManager=Library.Object;
            UserData.Setup(u=>u.GetUserData(User,movie)).Returns(new UserItemData{Key="collection-movie",Played=false});
            var key=UserId.ToString("N"); var state=Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key,"spoilerblur.json");
            state.Collections[boxSet.Id.ToString("N")]=new(); Assert.False(state.Movies.ContainsKey(movie.Id.ToString("N")));
            Plugin.Core.Manager.SaveUserConfiguration(key,"spoilerblur.json",state); SpoilerUserResolver.InvalidateUser(key); return movie;
        }
        /// <summary>Runs a trickplay tile request (Videos/{id}/Trickplay/{width}/{index}.jpg); with an ip it is anonymous and resolved by session-on-IP.</summary>
        public Task<(ActionExecutedContext Executed,DefaultHttpContext Http)> RunTrickplay(IActionResult original,Guid item,IPAddress? ip=null,Action<HttpContext>? arrange=null)
            => Run(original,controller:"Trickplay",action:"GetTrickplayTileImage",item:item,ip:ip,arrange:arrange);
        public async Task<(ActionExecutedContext Executed,DefaultHttpContext Http)> Run(IActionResult original,string type="Primary",string method="GET",string controller="Image",string action="GetItemImage",Guid? viewer=null,string query="",Guid? item=null,IPAddress? ip=null,Action<HttpContext>? arrange=null)
        {
            var http=new DefaultHttpContext(); var response=new ResponseFeature(); http.Features.Set<IHttpResponseFeature>(response); arrange?.Invoke(http);
            http.Request.Method=method; http.Request.QueryString=new QueryString(query);
            if(ip==null) http.User=new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId",(viewer??UserId).ToString())],"Test"));
            else http.Connection.RemoteIpAddress=ip;
            var services=new Mock<IServiceProvider>(); services.Setup(s=>s.GetService(typeof(ITrickplayManager))).Returns(Trickplay.Object); http.RequestServices=services.Object;
            var descriptor=new ActionDescriptor{RouteValues=new Dictionary<string,string?>{{"controller",controller},{"action",action}}};
            var ac=new ActionContext(http,new RouteData(),descriptor,new ModelStateDictionary());
            var arguments=controller=="Trickplay"
                ? new Dictionary<string,object?>{{"itemId",item??Movie.Id},{"width",320},{"index",0}}
                : new Dictionary<string,object?>{{"itemId",item??Movie.Id},{"imageType",type},{"imageIndex",0}};
            var executing=new ActionExecutingContext(ac,[],arguments,new object());
            var executed=new ActionExecutedContext(ac,[],new object()){Result=original};
            await Filter.OnActionExecutionAsync(executing,()=>{http.Response.Headers.CacheControl="public, max-age=31536000";http.Response.Headers.ETag="original";http.Response.Headers.LastModified="yesterday";return Task.FromResult(executed);});
            await response.Start(); return(executed,http);
        }
        public void Dispose(){Filter.Dispose();next.Dispose();SpoilerUserResolver.InvalidateUser(UserId.ToString("N"));foreach(var id in extraUsers) SpoilerUserResolver.InvalidateUser(id.ToString("N"));BaseItem.LibraryManager=previousLibrary!;Plugin.Dispose();}
    }
    private static void Private(HttpContext http,bool chapter=false)
    {
        Assert.Equal(chapter?"private, max-age=30, must-revalidate":"private, no-store, max-age=0, must-revalidate",http.Response.Headers.CacheControl.ToString());
        Assert.False(http.Response.Headers.ContainsKey("ETag")); Assert.False(http.Response.Headers.ContainsKey("Last-Modified"));
        Assert.Equal(true,http.Items[SpoilerBlurImageFilter.NoStoreHttpContextItem]);
    }
    private static double Contrast(byte[] bytes) { using var image=SKBitmap.Decode(bytes); return PosterBlurTests.Contrast(image); }
    // A re-encoded but unblurred checkerboard keeps nearly all of its contrast; the default intensity removes most of it.
    private static void Blurred(byte[] source,byte[] output)
    {
        var (before,after)=(Contrast(source),Contrast(output)); Assert.True(after<before/4,$"contrast {after} is not well below the source's {before}");
    }
    // "hide" is the default mode: with no safe parent art a directly guarded movie falls back to a blur.
    [Theory]
    [InlineData("Primary","blur")][InlineData("Thumb","blur")][InlineData("Screenshot","blur")][InlineData("Chapter","blur")]
    [InlineData("Primary","hide")][InlineData("Thumb","hide")][InlineData("Screenshot","hide")][InlineData("Chapter","hide")]
    public async Task Protected_movie_surfaces_replace_pixels_and_scrub_shared_cache_headers(string type,string mode)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode; var bytes=PosterBlurTests.Source();
        var (executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),type);
        var result=Assert.IsType<FileContentResult>(executed.Result);Assert.Equal("image/jpeg",result.ContentType);Assert.NotEqual(bytes,result.FileContents);Blurred(bytes,result.FileContents);
        using var image=SKBitmap.Decode(result.FileContents);Assert.Equal(96,image.Width);Private(http,type=="Chapter");
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Corrupt_protected_images_fail_closed_in_both_modes(string mode)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;
        var (executed,http)=await f.Run(new FileContentResult([1,2,3],"image/png"));
        var result=Assert.IsType<FileContentResult>(executed.Result); using var image=SKBitmap.Decode(result.FileContents);Assert.NotNull(image);Private(http);
    }
    [Fact]
    public async Task Stream_read_failure_returns_structural_fallback()
    {
        using var f=new Fixture();using var stream=new MemoryStream(PosterBlurTests.Source());stream.Dispose();
        var(executed,http)=await f.Run(new FileStreamResult(stream,"image/png"));
        var result=Assert.IsType<FileContentResult>(executed.Result);using var image=SKBitmap.Decode(result.FileContents);Assert.Equal(16,image.Width);Private(http);
    }
    [Theory]
    [InlineData(true,false,"Primary")][InlineData(false,true,"Primary")][InlineData(false,false,"Backdrop")]
    public async Task Watched_exempt_posters_and_disabled_artwork_keep_bytes_but_disallow_public_cache(bool watched,bool keep,string type)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerKeepMoviePosters=keep;f.Plugin.Plugin.Configuration.SpoilerBlurArtwork=false;
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Movie)).Returns(new UserItemData{Key="movie",Played=watched});
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,type);Assert.Same(original,executed.Result);Private(http);
    }
    [Theory]
    [InlineData(false,"Primary",true)][InlineData(true,"Primary",false)][InlineData(true,"Thumb",true)]
    public async Task Keep_season_posters_exempts_only_the_primary_image(bool keep,string type,bool replaced)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerKeepSeasonPosters=keep;
        var season=new Season{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,IndexNumber=2}; f.Library.Setup(l=>l.GetItemById(season.Id)).Returns(season);
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,type,item:season.Id);
        Assert.Equal(replaced,!ReferenceEquals(original,executed.Result));Private(http);
    }
    // Prefs.HideSeasonPosters=false opts a user out; true cannot re-hide what the admin keeps visible.
    [Theory]
    [InlineData(false,false,false)][InlineData(false,true,true)][InlineData(true,true,false)]
    public async Task Season_poster_user_preference_only_relaxes_the_admin_policy(bool keep,bool hide,bool replaced)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerKeepSeasonPosters=keep; f.SetPrefs(new SpoilerBlurUserPrefs{HideSeasonPosters=hide});
        // SetPrefs replaces only Prefs, so the fixture's guarded series stays.
        var season=new Season{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,IndexNumber=2}; f.Library.Setup(l=>l.GetItemById(season.Id)).Returns(season);
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,item:season.Id);
        Assert.Equal(replaced,!ReferenceEquals(original,executed.Result));Private(http);
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Head_preserves_body_result_but_scrubs_cache(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,method:"HEAD");Assert.Same(original,executed.Result);Private(http);
    }
    [Theory]
    [InlineData("Logo","Image","GetItemImage")][InlineData("Primary","Items","GetItems")][InlineData("Primary","Image","OtherAction")]
    public async Task Unrelated_routes_or_image_types_are_untouched(string type,string controller,string action)
    {
        using var f=new Fixture();var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,type,controller:controller,action:action);
        Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());Assert.False(http.Items.ContainsKey(SpoilerBlurImageFilter.NoStoreHttpContextItem));
    }
    [Fact]
    public async Task Guarded_users_cached_blur_does_not_leak_into_other_users_response()
    {
        using var f=new Fixture();var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(first,_)=await f.Run(original);Assert.NotSame(original,first.Result);
        var(second,http)=await f.Run(original,viewer:Guid.NewGuid());Assert.Same(original,second.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());
    }
    [Fact]
    public async Task Different_size_query_parameters_cannot_reuse_wrong_image_dimensions()
    {
        using var f=new Fixture();var(first,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(64,32),"image/png"),query:"?maxWidth=64");
        var(second,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(32,64),"image/png"),query:"?maxHeight=64");
        using var a=SKBitmap.Decode(Assert.IsType<FileContentResult>(first.Result).FileContents);using var b=SKBitmap.Decode(Assert.IsType<FileContentResult>(second.Result).FileContents);
        Assert.Equal(64,a.Width);Assert.Equal(32,b.Width);Assert.Equal(64,b.Height);
        // Same parameter, different value: the value is part of the key too.
        var(third,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(32,16),"image/png"),query:"?maxWidth=32");
        using var c=SKBitmap.Decode(Assert.IsType<FileContentResult>(third.Result).FileContents);Assert.Equal(32,c.Width);Assert.Equal(16,c.Height);
    }
    [Theory]
    [InlineData(99L,true)][InlineData(100L,false)][InlineData(101L,false)]
    public async Task Chapters_reveal_only_strictly_before_resume_position(long chapterStart,bool reveal)
    {
        using var f=new Fixture();
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Movie)).Returns(new UserItemData{Key="movie",PlaybackPositionTicks=100});
        f.Chapters.Setup(c=>c.GetChapter(f.Movie.Id,0)).Returns(new MediaBrowser.Model.Entities.ChapterInfo{StartPositionTicks=chapterStart});
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,"Chapter");
        Assert.Equal(reveal,ReferenceEquals(original,executed.Result));Private(http,true);
    }
    [Theory]
    [InlineData(true)][InlineData(false)]
    public async Task Disabled_master_or_user_without_scope_preserves_original(bool disableMaster)
    {
        using var f=new Fixture(guarded:disableMaster);f.Plugin.Plugin.Configuration.SpoilerBlurEnabled=!disableMaster;
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original);
        Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());
    }
    [Theory]
    [InlineData("stream","blur")][InlineData("physical","blur")][InlineData("virtual","blur")]
    [InlineData("stream","hide")][InlineData("physical","hide")][InlineData("virtual","hide")]
    public async Task All_supported_file_result_shapes_are_protected(string shape,string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var bytes=PosterBlurTests.Source();var path=Path.Combine(f.Plugin.Core.Root,"spoiler.png");await File.WriteAllBytesAsync(path,bytes);
        using var stream=new MemoryStream(bytes);
        IActionResult original=shape switch {"stream"=>new FileStreamResult(stream,"image/png"),"physical"=>new PhysicalFileResult(path,"image/png"),_=>new VirtualFileResult(path,"image/png")};
        var(executed,http)=await f.Run(original);var result=Assert.IsType<FileContentResult>(executed.Result);Assert.NotEqual(bytes,result.FileContents);Blurred(bytes,result.FileContents);Private(http);
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Higher_blur_intensity_removes_more_detail_in_both_modes(string mode)
    {
        async Task<double> At(int intensity)
        {
            using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;f.Plugin.Plugin.Configuration.SpoilerBlurIntensity=intensity;
            var(executed,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(),"image/png"));return Contrast(Assert.IsType<FileContentResult>(executed.Result).FileContents);
        }
        var(light,heavy)=(await At(10),await At(60));Assert.True(heavy<light/2,$"intensity 60 left contrast {heavy}, intensity 10 left {light}");
    }

    // Trickplay seek previews (#947): admin SpoilerBlurTrickplay caps protection, Prefs.HideTrickplay=false opts a user out.
    private static void Protected(byte[] source,ActionExecutedContext executed,HttpContext http)
    {
        var result=Assert.IsType<FileContentResult>(executed.Result);Assert.NotEqual(source,result.FileContents);Blurred(source,result.FileContents);Private(http);
    }
    [Theory]
    [InlineData("episode",true,null,true)][InlineData("episode",true,true,true)][InlineData("episode",true,false,false)]
    [InlineData("episode",false,null,false)][InlineData("episode",false,true,false)]
    [InlineData("movie",true,null,true)][InlineData("movie",false,null,false)][InlineData("movie",true,false,false)]
    public async Task Trickplay_tiles_follow_admin_switch_and_user_opt_out(string kind,bool admin,bool? hideTrickplay,bool protect)
    {
        using var f=new Fixture();Assert.True(new PluginConfiguration().SpoilerBlurTrickplay);
        f.Plugin.Plugin.Configuration.SpoilerBlurTrickplay=admin;f.SetPrefs(new SpoilerBlurUserPrefs{HideTrickplay=hideTrickplay});
        var bytes=PosterBlurTests.Source();var original=new FileContentResult(bytes,"image/jpeg");
        var(executed,http)=await f.RunTrickplay(original,kind=="episode"?f.Episode.Id:f.Movie.Id);
        if(protect) Protected(bytes,executed,http);
        // Opted out: original bytes, but never publicly cacheable so turning protection back on applies on the next fetch.
        else { Assert.Same(original,executed.Result);Private(http); }
    }
    [Fact]
    public async Task Trickplay_switch_off_leaves_tiles_outside_the_users_scope_untouched()
    {
        using var f=new Fixture(guarded:false);f.Plugin.Plugin.Configuration.SpoilerBlurTrickplay=false;
        var original=new FileContentResult(PosterBlurTests.Source(),"image/jpeg");var(executed,http)=await f.RunTrickplay(original,f.Episode.Id);
        Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());Assert.False(http.Items.ContainsKey(SpoilerBlurImageFilter.NoStoreHttpContextItem));
    }
    [Theory]
    [InlineData(true)][InlineData(false)]
    public async Task Trickplay_opt_out_skips_progressive_reveal_lookup_which_still_runs_when_protected(bool admin)
    {
        // A partially watched episode whose first tile sheet (10 thumbs x 1s) ends before the resume point.
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurTrickplay=admin;
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Episode)).Returns(new UserItemData{Key="episode",PlaybackPositionTicks=TimeSpan.FromMinutes(5).Ticks});
        f.Trickplay.Setup(t=>t.GetTrickplayResolutions(f.Episode.Id)).ReturnsAsync(new Dictionary<int,TrickplayInfo>{{320,new TrickplayInfo{ItemId=f.Episode.Id,Width=320,TileWidth=5,TileHeight=2,Interval=1000}}});
        var original=new FileContentResult(PosterBlurTests.Source(),"image/jpeg");var(executed,http)=await f.RunTrickplay(original,f.Episode.Id);
        Assert.Same(original,executed.Result);Private(http);
        f.Trickplay.Verify(t=>t.GetTrickplayResolutions(f.Episode.Id),admin?Times.Once():Times.Never());
    }
    // A spoilerblur.json with no Prefs object (or "Prefs": null) predates per-user prefs; it inherits trickplay protection.
    // The loader always materialises an empty Prefs, so "memory" seeds the per-request state cache with a genuinely null Prefs.
    [Theory]
    [InlineData("absent")][InlineData("null-on-disk")][InlineData("memory")]
    public async Task Trickplay_tiles_stay_protected_when_the_user_has_no_prefs_object(string source)
    {
        using var f=new Fixture();var key=f.UserId.ToString("N");var seriesKey=f.Episode.SeriesId.ToString("N");
        Action<HttpContext>? arrange=null;
        if(source=="absent") f.Plugin.Core.Manager.SaveUserConfiguration(key,"spoilerblur.json",new{Series=new Dictionary<string,object>{{seriesKey,new{}}}});
        else if(source=="null-on-disk") f.SetPrefs(null!);
        else
        {
            var state=new UserSpoilerBlur{Prefs=null!};state.Series[seriesKey]=new();
            arrange=http=>http.Items[SpoilerUserResolver.ContextKeyUserState+":"+key]=state;
        }
        SpoilerUserResolver.InvalidateUser(key);
        if(source=="absent") Assert.DoesNotContain("Prefs",File.ReadAllText(Path.Combine(f.Plugin.Core.ConfigRoot,key,"spoilerblur.json")));
        var bytes=PosterBlurTests.Source();var(executed,http)=await f.RunTrickplay(new FileContentResult(bytes,"image/jpeg"),f.Episode.Id,arrange:arrange);
        Protected(bytes,executed,http);
    }
    // A movie in scope only through an opted-in collection follows the same admin switch and per-user opt-out.
    [Theory]
    [InlineData(true,null,true)][InlineData(true,true,true)][InlineData(true,false,false)][InlineData(false,null,false)]
    public async Task Trickplay_tiles_of_a_collection_only_movie_follow_admin_switch_and_user_opt_out(bool admin,bool? hideTrickplay,bool protect)
    {
        using var f=new Fixture(guarded:false);var movie=f.AddCollectionOnlyMovie();
        f.Plugin.Plugin.Configuration.SpoilerBlurTrickplay=admin;f.SetPrefs(new SpoilerBlurUserPrefs{HideTrickplay=hideTrickplay});
        var bytes=PosterBlurTests.Source();var original=new FileContentResult(bytes,"image/jpeg");
        var(executed,http)=await f.RunTrickplay(original,movie.Id);
        // Opted out still registers no-store; an out-of-scope movie would instead keep its ETag and public cache headers.
        if(protect) Protected(bytes,executed,http); else { Assert.Same(original,executed.Result);Private(http); }
    }
    private static int ipCounter;
    // Anonymous tile request on an IP shared by two guarded users: the opt-out applies only when every in-scope user chose it.
    [Theory]
    [InlineData(null,true,true)][InlineData(true,true,true)][InlineData(false,true,false)][InlineData(null,false,false)]
    public async Task Shared_ip_trickplay_stays_protected_while_any_in_scope_user_inherits(bool? otherHide,bool otherInScope,bool protect)
    {
        using var f=new Fixture();f.SetPrefs(new SpoilerBlurUserPrefs{HideTrickplay=false});
        var other=new UserSpoilerBlur{Prefs=new SpoilerBlurUserPrefs{HideTrickplay=otherHide}};
        if(otherInScope) other.Series[f.Episode.SeriesId.ToString("N")]=new(); else other.Series[Guid.NewGuid().ToString("N")]=new();
        var otherId=f.AddUser(other);
        var ip=IPAddress.Parse("198.19."+(Interlocked.Increment(ref ipCounter)/250)+"."+(ipCounter%250+1));
        f.Sessions.SetupGet(s=>s.Sessions).Returns(new[]{f.UserId,otherId}.Select(id=>new SessionInfo(f.Sessions.Object,NullLogger.Instance){UserId=id,RemoteEndPoint=ip+":8096"}).ToArray());
        var bytes=PosterBlurTests.Source();var original=new FileContentResult(bytes,"image/jpeg");
        var(executed,http)=await f.RunTrickplay(original,f.Episode.Id,ip);
        if(protect) Protected(bytes,executed,http); else { Assert.Same(original,executed.Result);Private(http); }
    }

    [Fact]
    public async Task Replaced_stream_result_disposes_original_stream()
    {
        using var f=new Fixture();using var stream=new MemoryStream(PosterBlurTests.Source());
        var(executed,_)=await f.Run(new FileStreamResult(stream,"image/png"));
        Assert.IsType<FileContentResult>(executed.Result);
        Assert.False(stream.CanRead);
    }

    [Theory]
    [InlineData("HEAD",false)][InlineData("GET",true)]
    public async Task Unreplaced_stream_result_retains_mvc_ownership(string method,bool empty)
    {
        using var f=new Fixture();using var stream=new MemoryStream(empty?[]:PosterBlurTests.Source());var original=new FileStreamResult(stream,"image/png");
        var(executed,_)=await f.Run(original,method:method);Assert.Same(original,executed.Result);Assert.True(stream.CanRead);
    }

    // The viewer used to be read from the database for every guarded image. Episode and movie images
    // need only the viewer's identity (GetUserData reads its id), so on Jellyfin 12 a viewer that exists
    // is kept. On 10.11 every image still reads it, as before.
    [Fact]
    public async Task Guarded_episode_and_movie_images_keep_the_viewer_on_jellyfin_12()
    {
#if JF12
        const int readsPerLaterImage=0;
#else
        const int readsPerLaterImage=1;
#endif
        using var f=new Fixture();var bytes=PosterBlurTests.Source();
        foreach(var item in new[]{f.Episode.Id,f.Episode.Id,f.Movie.Id,f.Movie.Id})
        {
            var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:item);Protected(bytes,executed,http);
        }
        // Each image still reads its own watched state.
        f.UserData.Verify(u=>u.GetUserData(f.User,f.Episode),Times.Exactly(2));f.UserData.Verify(u=>u.GetUserData(f.User,f.Movie),Times.Exactly(2));
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(1+3*readsPerLaterImage));
        // A watched episode passes through on the next request, read through the same kept identity.
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Episode)).Returns(new UserItemData{Key="episode",Played=true});
        var original=new FileContentResult(bytes,"image/png");var(watched,watchedHttp)=await f.Run(original,item:f.Episode.Id);
        Assert.Same(original,watched.Result);Private(watchedHttp);f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(1+4*readsPerLaterImage));
    }

    [Fact]
    public async Task Deleting_the_viewer_drops_its_kept_identity_so_its_images_pass_through()
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();
        var(first,firstHttp)=await f.Run(new FileContentResult(bytes,"image/png"));Protected(bytes,first,firstHttp);
        f.Users.Setup(u=>u.GetUserById(f.UserId)).Returns((User?)null);
        await new UserIdentityCacheInvalidator(f.Identities).OnEvent(new UserDeletedEventArgs(f.User));
        var original=new FileContentResult(bytes,"image/png");var(executed,http)=await f.Run(original);
        Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(2));
    }

    // Unchanged: a viewer that doesn't exist is read again on every request, and its images pass through.
    [Fact]
    public async Task A_missing_viewer_is_read_on_every_request_and_passes_through()
    {
        using var f=new Fixture();f.Users.Setup(u=>u.GetUserById(f.UserId)).Returns((User?)null);
        for(var i=0;i<2;i++)
        {
            var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original);
            Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());
        }
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(2));
    }

    // Unchanged: a season poster walks GetEpisodes(user), which applies the viewer's library access and
    // parental limits, so each season request reads the viewer exactly once, fresh, whether or not an
    // episode or movie image has kept it.
    [Fact]
    public async Task Season_posters_read_the_viewer_once_per_request_and_fresh()
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();
        var season=new Season{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,IndexNumber=2};f.Library.Setup(l=>l.GetItemById(season.Id)).Returns(season);
        // Nothing kept yet (startup, expiry or a deletion): one read, as before.
        var(cold,coldHttp)=await f.Run(new FileContentResult(bytes,"image/png"),item:season.Id);Protected(bytes,cold,coldHttp);
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Once);
        // An episode image reads the viewer (a season read is never kept), then the season reads it once more.
        var(episode,episodeHttp)=await f.Run(new FileContentResult(bytes,"image/png"),item:f.Episode.Id);Protected(bytes,episode,episodeHttp);
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(2));
        var(warm,warmHttp)=await f.Run(new FileContentResult(bytes,"image/png"),item:season.Id);Protected(bytes,warm,warmHttp);
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(3));
        // The viewer is gone by the next season request: it passes through untouched, as it always did.
        f.Users.Setup(u=>u.GetUserById(f.UserId)).Returns((User?)null);
        var original=new FileContentResult(bytes,"image/png");var(executed,http)=await f.Run(original,item:season.Id);
        Assert.Same(original,executed.Result);Assert.Equal("original",http.Response.Headers.ETag.ToString());
        Assert.False(http.Items.ContainsKey(SpoilerBlurImageFilter.NoStoreHttpContextItem));
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(4));
    }

#if JF12
    [Fact]
    public void A_user_lookup_that_races_a_deletion_is_not_kept()
    {
        var users=new Mock<IUserManager>();var user=new User("racer","default","default"){Id=Guid.NewGuid()};var cache=new UserIdentityCache(users.Object);
        users.Setup(u=>u.GetUserById(user.Id)).Callback(()=>cache.Invalidate()).Returns(user);
        Assert.Same(user,cache.Get(user.Id));Assert.Same(user,cache.Get(user.Id));
        users.Verify(u=>u.GetUserById(user.Id),Times.Exactly(2));
        users.Setup(u=>u.GetUserById(user.Id)).Returns(user);
        Assert.Same(user,cache.Get(user.Id));Assert.Same(user,cache.Get(user.Id));
        users.Verify(u=>u.GetUserById(user.Id),Times.Exactly(3));
    }

    [Fact]
    public void A_failed_user_lookup_is_not_kept()
    {
        var users=new Mock<IUserManager>();var user=new User("flaky","default","default"){Id=Guid.NewGuid()};var cache=new UserIdentityCache(users.Object);
        users.SetupSequence(u=>u.GetUserById(user.Id)).Throws(new InvalidOperationException("database is locked")).Returns(user);
        Assert.Throws<InvalidOperationException>(()=>cache.Get(user.Id));
        Assert.Same(user,cache.Get(user.Id));Assert.Same(user,cache.Get(user.Id));
        users.Verify(u=>u.GetUserById(user.Id),Times.Exactly(2));
    }
#else
    // Jellyfin 10.11 keeps nothing: every lookup reads the user manager, as the image filter did before.
    [Fact]
    public void On_jellyfin_10_11_the_identity_cache_reads_every_time()
    {
        var users=new Mock<IUserManager>();var user=new User("viewer","default","default"){Id=Guid.NewGuid()};var cache=new UserIdentityCache(users.Object);
        users.Setup(u=>u.GetUserById(user.Id)).Returns(user);
        Assert.Same(user,cache.Get(user.Id));Assert.Same(user,cache.Get(user.Id));
        users.Verify(u=>u.GetUserById(user.Id),Times.Exactly(2));
    }
#endif

}
