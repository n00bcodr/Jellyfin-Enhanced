using System.Net;
using System.Security.Claims;
using Jellyfin.Data.Events.Users;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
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
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;

namespace JE.Tests.Features.SpoilerGuard;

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
        public readonly ImageBlurService Renders;
        public readonly SeriesProgressFake Progress;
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
            var markers=new SpoilerIdentityService(Users.Object,Plugin.Core.Logger,Plugin.Core.Paths.Object);
            var identity=new RequestIdentityService(Sessions.Object,Users.Object,markers,Plugin.Core.Logger);
            var resolver=new SpoilerUserResolver(Plugin.Core.Manager,Library.Object,Plugin.Core.Logger,identity);
            next=SeriesProgressFake.Service(Library.Object,Users.Object,UserData.Object,Plugin.Core.Logger,out Progress);
            Identities=new UserIdentityCache(Users.Object);
            Renders=new ImageBlurService(Plugin.Core.Logger);
            Filter=new SpoilerBlurImageFilter(Library.Object,UserData.Object,Chapters.Object,resolver,Renders,next,Identities,Plugin.Core.Logger);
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
            // Linked children are resolved in a batch through GetItemList(ItemIds).
            Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[]{movie});
            BaseItem.LibraryManager=Library.Object;
            UserData.Setup(u=>u.GetUserData(User,movie)).Returns(new UserItemData{Key="collection-movie",Played=false});
            var key=UserId.ToString("N"); var state=Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key,"spoilerblur.json");
            state.Collections[boxSet.Id.ToString("N")]=new(); Assert.False(state.Movies.ContainsKey(movie.Id.ToString("N")));
            Plugin.Core.Manager.SaveUserConfiguration(key,"spoilerblur.json",state); SpoilerUserResolver.InvalidateUser(key); return movie;
        }
        /// <summary>Adds the second file of <paramref name="owner"/>, a plain video of its own that only its owner knows about.</summary>
        public Video AddPart(Video owner)
        {
            var part=new Video{Id=Guid.NewGuid(),OwnerId=owner.Id,Path="/media/Secret - part2.mkv"};
            owner.AdditionalParts=[part.Path];Library.Setup(l=>l.GetItemById(part.Id)).Returns(part);return part;
        }
        /// <summary>Adds an unwatched second version of <paramref name="film"/>, an item of its own.</summary>
        public Movie AddVersion(Movie film)
        {
            var version=new Movie{Id=Guid.NewGuid(),PrimaryVersionId=film.Id,OwnerId=film.Id};
            Library.Setup(l=>l.GetItemById(version.Id)).Returns(version);
            UserData.Setup(u=>u.GetUserData(User,version)).Returns(new UserItemData{Key="version",Played=false});
            Library.Setup(l=>l.GetItemIds(It.Is<InternalItemsQuery>(q=>q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie)))).Returns([film.Id]);
            Library.Setup(l=>l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid>{film.Id});
            Library.Setup(l=>l.GetLocalAlternateVersionIds(film)).Returns([version.Id]);
            return version;
        }
        /// <summary>Gives the guarded episode's series a Backdrop (its episodes' hide-mode parent art), and optionally a Primary (its seasons'), and returns the Backdrop's path.</summary>
        public string AddSeriesBackdrop(byte[] bytes,byte[]? primary=null)
        {
            var path=Path.Combine(Plugin.Core.Root,"series-backdrop.png");File.WriteAllBytes(path,bytes);
            var images=new List<ItemImageInfo>{new(){Path=path,Type=MediaBrowser.Model.Entities.ImageType.Backdrop}};
            if(primary!=null) { var primaryPath=Path.Combine(Plugin.Core.Root,"series-primary.png");File.WriteAllBytes(primaryPath,primary);images.Add(new(){Path=primaryPath,Type=MediaBrowser.Model.Entities.ImageType.Primary}); }
            var series=new Series{Id=Episode.SeriesId,ImageInfos=images.ToArray()};
            Library.Setup(l=>l.GetItemById(Episode.SeriesId)).Returns(series);return path;
        }
        /// <summary>Adds a season of the guarded series; none of its episodes is watched.</summary>
        public Season AddSeason(int index)
        {
            var season=new Season{Id=Guid.NewGuid(),SeriesId=Episode.SeriesId,IndexNumber=index};
            Library.Setup(l=>l.GetItemById(season.Id)).Returns(season);BaseItem.LibraryManager=Library.Object;return season;
        }
        /// <summary>Adds another unwatched episode of the guarded series.</summary>
        public Episode AddEpisode()
        {
            var episode=new Episode{Id=Guid.NewGuid(),SeriesId=Episode.SeriesId,ParentIndexNumber=1,IndexNumber=3};
            Library.Setup(l=>l.GetItemById(episode.Id)).Returns(episode);return episode;
        }
        /// <summary>Adds a BoxSet with its own Primary art whose linked children are <paramref name="movies"/>.</summary>
        public BoxSet AddCollection(byte[] art,params Movie[] movies)
        {
            var id=Guid.NewGuid();var path=Path.Combine(Plugin.Core.Root,"collection-"+id.ToString("N")+".png");File.WriteAllBytes(path,art);
            var boxSet=new BoxSet{Id=id,LinkedChildren=movies.Select(m=>new LinkedChild{ItemId=m.Id}).ToArray(),ImageInfos=[new ItemImageInfo{Path=path,Type=MediaBrowser.Model.Entities.ImageType.Primary}]};
            Library.Setup(l=>l.GetItemById(id)).Returns(boxSet);
            foreach(var movie in movies) Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[]{movie});
            BaseItem.LibraryManager=Library.Object;return boxSet;
        }
        /// <summary>Runs a trickplay tile request (Videos/{id}/Trickplay/{width}/{index}.jpg); with an ip it is anonymous and resolved by session-on-IP.</summary>
        public Task<(ActionExecutedContext Executed,DefaultHttpContext Http)> RunTrickplay(IActionResult original,Guid item,IPAddress? ip=null,Action<HttpContext>? arrange=null,IDictionary<string,object?>? args=null,Guid? viewer=null)
            => Run(original,controller:"Trickplay",action:"GetTrickplayTileImage",item:item,ip:ip,arrange:arrange,args:args,viewer:viewer);
        /// <summary>Runs one image request through the filter; <paramref name="args"/> adds or replaces bound action arguments (route-bound ones included).</summary>
        public async Task<(ActionExecutedContext Executed,DefaultHttpContext Http)> Run(IActionResult original,string type="Primary",string method="GET",string controller="Image",string action="GetItemImage",Guid? viewer=null,string query="",Guid? item=null,IPAddress? ip=null,Action<HttpContext>? arrange=null,IDictionary<string,object?>? args=null,Func<HttpContext,IActionResult?>? notModified=null)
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
            if(args!=null) foreach(var (name,value) in args) arguments[name]=value;
            var executing=new ActionExecutingContext(ac,[],arguments,new object());
            var executed=new ActionExecutedContext(ac,[],new object()){Result=original};
            await Filter.OnActionExecutionAsync(executing,()=>{http.Response.Headers.CacheControl="public, max-age=31536000";http.Response.Headers.ETag="original";http.Response.Headers.LastModified="yesterday";executed.Result=notModified?.Invoke(http)??original;return Task.FromResult(executed);});
            await response.Start(); return(executed,http);
        }
        public void Dispose(){next.Dispose();SpoilerUserResolver.InvalidateUser(UserId.ToString("N"));foreach(var id in extraUsers) SpoilerUserResolver.InvalidateUser(id.ToString("N"));BaseItem.LibraryManager=previousLibrary!;Plugin.Dispose();}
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
    // Part 2 of a film or episode split into files: its own item, whose images are frames of its file.
    [Theory]
    [InlineData(true,"Primary")][InlineData(true,"Chapter")][InlineData(false,"Primary")][InlineData(false,"Chapter")]
    public async Task The_other_files_of_a_guarded_title_are_protected_until_the_title_is_watched(bool film,string type)
    {
        using var f=new Fixture(); var bytes=PosterBlurTests.Source(); Video owner=film?f.Movie:f.Episode; var part=f.AddPart(owner);
        // Keeping film posters keeps the poster, and a part has none: its Primary is a frame of the film. A resume point
        // in the first file says nothing about scenes of the second.
        f.Plugin.Plugin.Configuration.SpoilerKeepMoviePosters=true;
        f.UserData.Setup(u=>u.GetUserData(f.User,(BaseItem)owner)).Returns(new UserItemData{Key="owner",Played=false,PlaybackPositionTicks=TimeSpan.FromHours(1).Ticks});
        f.Chapters.Setup(c=>c.GetChapter(It.IsAny<Guid>(),0)).Returns(new MediaBrowser.Model.Entities.ChapterInfo{StartPositionTicks=0});
        f.Trickplay.Setup(t=>t.GetTrickplayResolutions(It.IsAny<Guid>())).ReturnsAsync(new Dictionary<int,Jellyfin.Database.Implementations.Entities.TrickplayInfo>{[320]=new(){TileWidth=10,TileHeight=10,Interval=1000}});
        var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),type,item:part.Id);
        Blurred(bytes,Assert.IsType<FileContentResult>(executed.Result).FileContents);Private(http,type=="Chapter");
        var tile=new FileContentResult(bytes,"image/jpeg");Assert.NotSame(tile,(await f.RunTrickplay(tile,part.Id)).Executed.Result);
        f.UserData.Setup(u=>u.GetUserData(f.User,(BaseItem)owner)).Returns(new UserItemData{Key="owner",Played=true});
        var watched=new FileContentResult(bytes,"image/png");Assert.Same(watched,(await f.Run(watched,type,item:part.Id)).Executed.Result);
    }
    // The picture, chapter pictures and trickplay of a trailer or a deleted scene are frames of what the user has not seen. The
    // settings that keep a title's own poster or thumbnail are not about them.
    [Theory]
    [InlineData("film")][InlineData("episode")][InlineData("season")][InlineData("series")]
    public async Task An_extra_of_a_guarded_title_shows_the_series_backdrop_or_a_blur(string of)
    {
        using var f=new Fixture();var config=f.Plugin.Plugin.Configuration;config.SpoilerBlurMode="hide";
        config.SpoilerKeepMoviePosters=config.SpoilerKeepSeasonPosters=config.SpoilerKeepEpisodeThumbnails=true;config.SpoilerNextEpisodeStripImage=false;
        f.AddSeriesBackdrop(Solid(SKColors.Blue));
        BaseItem owner=of switch{"film"=>f.Movie,"episode"=>f.Episode,"season"=>f.AddSeason(1),_=>f.Library.Object.GetItemById(f.Episode.SeriesId)!};
        var extra=new Video{Id=Guid.NewGuid(),OwnerId=owner.Id,ExtraType=MediaBrowser.Model.Entities.ExtraType.DeletedScene};
        f.Library.Setup(l=>l.GetItemById(extra.Id)).Returns(extra);
        foreach(var type in new[]{"Primary","Thumb","Chapter"})
        {
            var original=new FileContentResult(PosterBlurTests.Source(96,54),"image/png");var(executed,http)=await f.Run(original,type,item:extra.Id);
            if(of=="film") Blurred(original.FileContents,Output(executed)); else ShowsParent(SKColors.Blue,executed,96,54);
            Private(http,type=="Chapter");
        }
        var tile=Png(320,180);Assert.NotSame(tile,(await f.RunTrickplay(tile,extra.Id)).Executed.Result);
        if(owner is not Video) return;
        f.UserData.Setup(u=>u.GetUserData(f.User,owner)).Returns(new UserItemData{Key="owner",Played=true});
        var watched=new FileContentResult(PosterBlurTests.Source(),"image/png");Assert.Same(watched,(await f.Run(watched,item:extra.Id)).Executed.Result);
    }
    // The 4K file of a guarded film is a movie of its own, with its own artwork, chapter images and trickplay tiles.
    [Theory]
    [InlineData("Primary","blur",false)][InlineData("Chapter","blur",false)][InlineData("Primary","hide",false)][InlineData("Primary","hide",true)]
    public async Task Another_version_of_a_guarded_film_is_protected_like_the_film(string type,string mode,bool viaCollection)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode; var bytes=PosterBlurTests.Source();
        var film=viaCollection?f.AddCollectionOnlyMovie():f.Movie; var version=f.AddVersion(film);
        var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),type,item:version.Id);
        Blurred(bytes,Assert.IsType<FileContentResult>(executed.Result).FileContents);Private(http,type=="Chapter");
        var tile=new FileContentResult(bytes,"image/jpeg");var(sheet,_)=await f.RunTrickplay(tile,version.Id);Assert.NotSame(tile,sheet.Result);
    }
    // A 4K file added after the film was watched has no watched mark of its own.
    [Fact]
    public async Task Another_version_of_a_watched_film_shows_its_images()
    {
        using var f=new Fixture();var version=f.AddVersion(f.Movie);
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Movie)).Returns(new UserItemData{Key="movie",Played=true});
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");Assert.Same(original,(await f.Run(original,item:version.Id)).Executed.Result);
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
    [InlineData(false,"Primary",true)][InlineData(true,"Primary",false)][InlineData(true,"Thumb",false)][InlineData(true,"Screenshot",true)][InlineData(true,"Chapter",true)]
    public async Task Keep_episode_thumbnails_exempts_only_primary_and_thumb(bool keep,string type,bool replaced)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerKeepEpisodeThumbnails=keep;
        var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,type,item:f.Episode.Id);
        Assert.Equal(replaced,!ReferenceEquals(original,executed.Result));if(type!="Chapter")Private(http); // chapter images are cached briefly for scrubbing
    }
    [Theory]
    [InlineData("Primary", false)]
    [InlineData("Thumb", false)]
    [InlineData("Screenshot", true)]
    [InlineData("Chapter", true)]
    public async Task Personal_episode_picture_choice_does_not_reveal_other_images(string type, bool protectedImage)
    {
        using var f = new Fixture();
        f.SetPrefs(new SpoilerBlurUserPrefs { HideEpisodeThumbnails = false });
        var original = new FileContentResult(PosterBlurTests.Source(), "image/png");
        var (executed, _) = await f.Run(original, type, item: f.Episode.Id);
        Assert.Equal(protectedImage, !ReferenceEquals(original, executed.Result));
    }

    [Fact]
    public async Task Pausing_then_resuming_preserves_the_guarded_series()
    {
        using var f = new Fixture();
        foreach (var enabled in new[] { false, true })
        {
            f.SetPrefs(new SpoilerBlurUserPrefs { Enabled = enabled });
            var original = new FileContentResult(PosterBlurTests.Source(), "image/png");
            var (executed, _) = await f.Run(original, "Primary", item: f.Episode.Id);
            Assert.Equal(enabled, !ReferenceEquals(original, executed.Result));
        }
    }

    // Advanced mode may show the picture of the next unwatched episode, and only that one, unless the viewer opted out.
    [Theory]
    [InlineData(true,false,null,false)][InlineData(false,false,null,true)][InlineData(true,true,null,true)][InlineData(true,false,false,true)]
    public async Task The_next_episodes_picture_shows_only_where_advanced_mode_allows_it(bool advanced,bool strip,bool? useCategories,bool replaced)
    {
        using var f=new Fixture(); var config=f.Plugin.Plugin.Configuration; var bytes=PosterBlurTests.Source(); var later=f.AddEpisode();
        (config.SpoilerAdvancedMode,config.SpoilerNextEpisodeStripImage,config.SpoilerKeepEpisodeThumbnails)=(advanced,strip,false);
        f.SetPrefs(new SpoilerBlurUserPrefs{UseAdvancedCategories=useCategories});
        f.Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.IsPlayed==false&&q.ParentId==f.Episode.SeriesId))).Returns(new BaseItem[]{f.Episode});
        async Task<bool> Replaced(Guid item,string type){var original=new FileContentResult(bytes,"image/png");return !ReferenceEquals(original,(await f.Run(original,type,item:item)).Executed.Result);}
        Assert.Equal(replaced,await Replaced(f.Episode.Id,"Primary"));
        Assert.True(await Replaced(f.Episode.Id,"Chapter")); Assert.True(await Replaced(later.Id,"Primary"));
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Head_preserves_body_result_but_scrubs_cache(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var original=new FileContentResult(PosterBlurTests.Source(),"image/png");var(executed,http)=await f.Run(original,method:"HEAD");Assert.Same(original,executed.Result);Private(http);
    }
    // The address with a version (tag) changes when a guard comes; the one without stays, and so would the clear copy of a proxy that keeps pictures.
    [Theory]
    [InlineData(null,"private, no-cache")][InlineData("","private, no-cache")][InlineData("abc123","public, max-age=31536000")]
    [InlineData("sb-0011aabb-abc123","private, no-cache")] // a version a guarded answer handed out
    public async Task An_open_image_whose_address_has_no_version_is_not_for_a_proxy_to_keep(string? tag,string cache)
    {
        using var f=new Fixture(guarded:false);var original=new FileContentResult(PosterBlurTests.Source(),"image/png");
        var(executed,http)=await f.Run(original,args:new Dictionary<string,object?>{{"tag",tag}});
        Assert.Same(original,executed.Result);Assert.Equal(cache,http.Response.Headers.CacheControl.ToString());
        // What an unchanged picture is confirmed by, without sending it again.
        Assert.Equal("yesterday",http.Response.Headers.LastModified.ToString());Assert.False(http.Items.ContainsKey(SpoilerBlurImageFilter.NoStoreHttpContextItem));
    }
    // The clear picture of a paused account must not be kept under the address a guarded answer gave: it is the same one after the resume.
    [Fact]
    public async Task A_paused_accounts_open_image_is_not_kept_under_a_guarded_version()
    {
        using var f=new Fixture();f.SetPrefs(new SpoilerBlurUserPrefs{Enabled=false});var original=new FileContentResult(PosterBlurTests.Source(),"image/png");
        var(executed,http)=await f.Run(original,item:f.Episode.Id,args:new Dictionary<string,object?>{{"tag","sb-0011aabb-abc123"}});
        Assert.Same(original,executed.Result);Assert.Equal("private, no-cache",http.Response.Headers.CacheControl.ToString());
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
    // Jellyfin truncates and rewrites a resized image in its cache, so what reads as nothing here can be the whole image by
    // the time MVC sends the file.
    [Theory]
    [InlineData("empty","blur")][InlineData("missing","blur")][InlineData("empty stream","blur")]
    [InlineData("empty","hide")][InlineData("missing","hide")][InlineData("empty stream","hide")]
    public async Task An_image_that_reads_as_nothing_is_never_sent_as_it_is(string kind,string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var path=Path.Combine(f.Plugin.Core.Root,"resized.png");
        if(kind=="empty"){await File.WriteAllBytesAsync(path,[]);File.SetLastWriteTimeUtc(path,DateTime.UtcNow.AddMinutes(-5));}
        IActionResult original=kind=="empty stream"?new FileStreamResult(new MemoryStream(),"image/png"):new PhysicalFileResult(path,"image/png");
        var(executed,http)=await f.Run(original);
        using var image=SKBitmap.Decode(Assert.IsType<FileContentResult>(executed.Result).FileContents);Assert.NotNull(image);Private(http);
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task An_image_Jellyfin_is_still_writing_is_read_once_it_is_whole(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var path=Path.Combine(f.Plugin.Core.Root,"resized.png");
        var written=new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc);var clock=new VirtualClock(written);f.Filter.Clock=clock;
        void Write(byte[] bytes){File.WriteAllBytes(path,bytes);File.SetLastWriteTimeUtc(path,written);}
        Write([]);var running=f.Run(new PhysicalFileResult(path,"image/png"));await clock.Waiting();
        var whole=PosterBlurTests.Source();Write(whole);clock.Advance(TimeSpan.FromSeconds(1));
        var(executed,http)=await running;Protected(whole,executed,http);
    }
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task An_answer_without_an_image_stays_as_it_is(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;
        foreach(var answer in new IActionResult[]{new NotFoundResult(),new StatusCodeResult(StatusCodes.Status304NotModified)}) Assert.Same(answer,(await f.Run(answer)).Executed.Result);
    }
    // Jellyfin's own "not modified" (ImageController.GetImageResult): the date a browser sends back is read as the server's
    // local time and held against the file's in UTC, so east of UTC every copy counts as new enough for hours.
    private static readonly DateTime Written=new(2026,12,27,1,2,3,456,DateTimeKind.Utc);
    private static IActionResult? NotModified(HttpContext http,string? tag,int hoursEast)
    {
        var known=!string.IsNullOrEmpty(tag)&&http.Request.Headers.IfNoneMatch==$"\"{tag}\"";
        var sent=DateTimeOffset.TryParse(http.Request.Headers.IfModifiedSince,System.Globalization.CultureInfo.InvariantCulture,out var date);
        if(!known&&!(sent&&Written<=date.ToOffset(TimeSpan.FromHours(hoursEast)).DateTime)) return null;
        http.Response.StatusCode=StatusCodes.Status304NotModified;return new ContentResult();
    }
    private static Action<HttpContext> Copy(bool byTag,bool byDate)=>http=>
    {
        if(byTag) http.Request.Headers.IfNoneMatch="\"abc123\"";
        if(byDate) http.Request.Headers.IfModifiedSince=Written.ToString("R",System.Globalization.CultureInfo.InvariantCulture);
    };
    [Theory]
    [InlineData("Primary","blur",false,true)][InlineData("Primary","hide",false,true)][InlineData("Primary","blur",true,false)]
    [InlineData("Primary","hide",true,true)][InlineData("Chapter","blur",false,true)][InlineData("Backdrop","hide",true,true)]
    public async Task A_browser_that_asks_about_its_clear_copy_of_a_guarded_picture_gets_the_covered_one(string type,string mode,bool byTag,bool byDate)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;f.Plugin.Plugin.Configuration.SpoilerBlurArtwork=true;var bytes=PosterBlurTests.Source();
        var tag=byTag?"abc123":null;
        var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),type,arrange:Copy(byTag,byDate),args:new Dictionary<string,object?>{{"tag",tag}},notModified:h=>NotModified(h,tag,8));
        var result=Assert.IsType<FileContentResult>(executed.Result);Blurred(bytes,result.FileContents);Assert.Equal(StatusCodes.Status200OK,http.Response.StatusCode);Private(http,type=="Chapter");
    }
    // What is shown as it is keeps its cheap answer: nobody guards it, it is watched, or a setting leaves it open.
    [Theory]
    [InlineData("nobody",true,false)][InlineData("nobody",false,true)][InlineData("watched",true,false)][InlineData("watched",false,true)]
    [InlineData("setting",true,false)][InlineData("setting",false,true)][InlineData("artwork",false,true)][InlineData("off",false,true)]
    public async Task A_browser_that_asks_about_its_copy_of_an_open_picture_is_told_it_still_holds(string open,bool byTag,bool byDate)
    {
        using var f=new Fixture(guarded:open!="nobody");var config=f.Plugin.Plugin.Configuration;config.SpoilerKeepMoviePosters=open=="setting";config.SpoilerBlurArtwork=false;config.SpoilerBlurEnabled=open!="off";
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Movie)).Returns(new UserItemData{Key="movie",Played=open=="watched"});
        var tag=byTag?"abc123":null;
        var(executed,http)=await f.Run(new FileContentResult(PosterBlurTests.Source(),"image/png"),open=="artwork"?"Backdrop":"Primary",arrange:Copy(byTag,byDate),args:new Dictionary<string,object?>{{"tag",tag}},notModified:h=>NotModified(h,tag,8));
        Assert.IsType<ContentResult>(executed.Result);Assert.Equal(StatusCodes.Status304NotModified,http.Response.StatusCode);
    }
    // Another plugin may answer a picture with the address it is at. The client would load it from there as it is.
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task A_protected_picture_is_not_shown_through_a_redirect(string mode)
    {
        using var f=new Fixture(); f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;
        var(executed,http)=await f.Run(new RedirectResult("https://pictures.example/secret.jpg"));
        using var image=SKBitmap.Decode(Assert.IsType<FileContentResult>(executed.Result).FileContents);Assert.Equal(16,image.Width);Private(http);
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

    // On an address several people share, any of them may be asking. A title only one of them guards follows that one's progress, so
    // their own television shows what they have watched. One that two guard stays covered until both have come that far.
    [Theory]
    [InlineData("movie","nobody",false)][InlineData("chapter","nobody",false)][InlineData("episode","nobody",false)][InlineData("next episode","nobody",false)][InlineData("tile","nobody",false)][InlineData("season","nobody",false)]
    [InlineData("movie","behind",true)][InlineData("chapter","behind",true)][InlineData("episode","behind",true)][InlineData("next episode","behind",true)][InlineData("tile","behind",true)][InlineData("season","behind",true)]
    [InlineData("next episode","has begun it",true)]
    [InlineData("movie","as far",false)][InlineData("chapter","as far",false)][InlineData("episode","as far",false)][InlineData("next episode","as far",false)][InlineData("tile","as far",false)][InlineData("season","as far",false)]
    public async Task What_two_people_at_one_address_guard_opens_when_both_have_seen_it(string asked,string other,bool covered)
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();var original=new FileContentResult(bytes,"image/jpeg");
        var otherId=f.AddUser(other=="nobody"?new UserSpoilerBlur():f.Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(f.UserId.ToString("N"),"spoilerblur.json"));var second=f.Users.Object.GetUserById(otherId)!;
        var ip=IPAddress.Parse("198.19."+(Interlocked.Increment(ref ipCounter)/250)+"."+(ipCounter%250+1));
        // Watched, or watched past the chapter and the tile.
        var watched=asked is "movie" or "episode";var seen=new UserItemData{Key="seen",Played=watched,PlaybackPositionTicks=watched?0:TimeSpan.FromHours(2).Ticks};
        foreach(var item in new BaseItem[]{f.Movie,f.Episode})
        {
            f.UserData.Setup(u=>u.GetUserData(f.User,item)).Returns(seen);
            f.UserData.Setup(u=>u.GetUserData(second,item)).Returns(other=="as far"?seen:new UserItemData{Key="new"});
        }
        var season=f.AddSeason(2);var started=new Episode{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,SeasonId=season.Id,ParentIndexNumber=2,IndexNumber=1};
        f.Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.ParentId==f.Episode.SeriesId))).Returns(new BaseItem[]{season,started});
        f.UserData.Setup(u=>u.GetUserData(It.IsAny<User>(),started)).Returns((User user,BaseItem _)=>new UserItemData{Key="started",Played=user.Id==f.UserId||other=="as far"});
        f.Progress.Next=(user,_)=>user.Id==f.UserId||other=="as far"?new(f.Episode.Id,1,2):new(Guid.NewGuid(),1,1);
        f.Sessions.SetupGet(s=>s.Sessions).Returns(new[]{f.UserId,otherId}.Select(id=>new SessionInfo(f.Sessions.Object,NullLogger.Instance){UserId=id,RemoteEndPoint=ip+":8096"}).ToArray());
        f.Chapters.Setup(c=>c.GetChapter(f.Movie.Id,0)).Returns(new MediaBrowser.Model.Entities.ChapterInfo{StartPositionTicks=1});
        f.Trickplay.Setup(t=>t.GetTrickplayResolutions(It.IsAny<Guid>())).ReturnsAsync(new Dictionary<int,TrickplayInfo>{[320]=new(){Width=320,TileWidth=10,TileHeight=10,Interval=1000,ThumbnailCount=100}});
        (f.Plugin.Plugin.Configuration.SpoilerAdvancedMode,f.Plugin.Plugin.Configuration.SpoilerNextEpisodeStripImage)=(true,asked!="next episode");
        if(asked=="next episode") foreach(var user in new[]{f.User,second}) f.UserData.Setup(u=>u.GetUserData(user,f.Episode)).Returns(new UserItemData{Key="new",PlaybackPositionTicks=user==second&&other=="has begun it"?TimeSpan.FromMinutes(9).Ticks:0});
        var(executed,http)=asked switch
        {
            "movie"=>await f.Run(original,ip:ip),
            "chapter"=>await f.Run(original,"Chapter",ip:ip),
            "tile"=>await f.RunTrickplay(original,f.Episode.Id,ip),
            "season"=>await f.Run(original,item:season.Id,ip:ip),
            _=>await f.Run(original,item:f.Episode.Id,ip:ip),
        };
        Private(http,asked=="chapter");
        if(covered) Blurred(bytes,Assert.IsType<FileContentResult>(executed.Result).FileContents); else Assert.Same(original,executed.Result);
    }

    // The rule for a shared address, over every pair of people and in both orders: a picture is covered there exactly when one of them,
    // asking alone and signed in, would see it covered.
    [Theory]
    [InlineData("movie","Primary")][InlineData("movie","Screenshot")][InlineData("movie","Backdrop")][InlineData("movie","Chapter")][InlineData("movie","tile")]
    [InlineData("episode","Primary")][InlineData("episode","Thumb")][InlineData("episode","Screenshot")][InlineData("episode","Chapter")][InlineData("episode","tile")]
    [InlineData("season","Primary")][InlineData("season","Thumb")]
    public async Task A_shared_address_covers_what_one_of_its_people_would_see_covered(string kind,string type)
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();
        var config=f.Plugin.Plugin.Configuration;(config.SpoilerAdvancedMode,config.SpoilerNextEpisodeStripImage,config.SpoilerBlurArtwork)=(true,false,true);
        var season=f.AddSeason(2);var first=new Episode{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,SeasonId=season.Id,ParentIndexNumber=2,IndexNumber=1};
        f.Library.Setup(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.ParentId==f.Episode.SeriesId))).Returns(new BaseItem[]{season,first});
        f.Chapters.Setup(c=>c.GetChapter(It.IsAny<Guid>(),0)).Returns(new MediaBrowser.Model.Entities.ChapterInfo{StartPositionTicks=TimeSpan.FromMinutes(1).Ticks});
        f.Trickplay.Setup(t=>t.GetTrickplayResolutions(It.IsAny<Guid>())).ReturnsAsync(new Dictionary<int,TrickplayInfo>{[320]=new(){Width=320,TileWidth=10,TileHeight=10,Interval=1000,ThumbnailCount=100}});
        BaseItem item=kind switch{"movie"=>f.Movie,"episode"=>f.Episode,_=>season};

        // Who guards nothing, and who guards the title with each way of having come so far and each choice of their own.
        var people=new Dictionary<Guid,(string Who,int Seen,bool Next)>();
        foreach(var guards in new[]{false,true}) foreach(var seen in new[]{0,1,120,-1}) foreach(var next in new[]{false,true}) foreach(var shows in new[]{false,true}) foreach(var copy in new[]{1,2})
        {
            if(!guards&&(seen!=0||next||shows)||next&&kind!="episode"||shows&&type!="tile"&&kind!="season"||kind=="season"&&seen is 1 or 120) continue;
            var state=new UserSpoilerBlur{Prefs=shows?new(){HideTrickplay=false,HideSeasonPosters=false}:null};
            if(guards) { state.Movies[f.Movie.Id.ToString("N")]=new();state.Series[f.Episode.SeriesId.ToString("N")]=new(); }
            people[f.AddUser(state)]=($"{(guards?"guards":"guards nothing")}, {(seen<0?"watched":seen+" min")}{(next?", next":"")}{(shows?", own choice shows it":"")}",seen,next);
        }
        f.UserData.Setup(u=>u.GetUserData(It.IsAny<User>(),It.IsAny<BaseItem>())).Returns((User user,BaseItem _)=>new UserItemData{Key="seen",Played=people[user.Id].Seen<0,PlaybackPositionTicks=Math.Max(0,people[user.Id].Seen)*TimeSpan.TicksPerMinute});
        f.Progress.Next=(user,_)=>people[user.Id].Next?new(f.Episode.Id,1,2):new(Guid.NewGuid(),1,1);
        async Task<bool> Covered(Guid? alone,params Guid[] at)
        {
            var original=new FileContentResult(bytes,"image/jpeg");
            var ip=alone!=null?null:IPAddress.Parse("198.19."+(Interlocked.Increment(ref ipCounter)/250)+"."+(ipCounter%250+1));
            f.Sessions.SetupGet(s=>s.Sessions).Returns(at.Select(id=>new SessionInfo(f.Sessions.Object,NullLogger.Instance){UserId=id,RemoteEndPoint=ip+":8096"}).ToArray());
            var(executed,_)=type=="tile"?await f.RunTrickplay(original,item.Id,ip,viewer:alone):await f.Run(original,type,item:item.Id,ip:ip,viewer:alone);
            return !ReferenceEquals(original,executed.Result);
        }

        var alone=new Dictionary<Guid,bool>();foreach(var id in people.Keys) alone[id]=await Covered(id);
        Assert.Contains(true,alone.Values);Assert.Contains(false,alone.Values);
        var wrong=new List<string>();
        foreach(var one in people.Keys) foreach(var other in people.Keys) if(one!=other&&await Covered(null,one,other)!=(alone[one]||alone[other]))
            wrong.Add($"{(alone[one]||alone[other]?"SHOWN":"covered for nobody")}: {people[one].Who} | {people[other].Who}");
        Assert.True(wrong.Count==0,wrong.Count+" wrong\n"+string.Join("\n",wrong.Distinct().Take(40)));
    }

    // Over the decode budget: a flat placeholder in both modes, never the original and never a blur of it.
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Images_over_the_decode_budget_get_a_placeholder_in_both_modes(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;
        var(executed,http)=await f.Run(new FileContentResult(PosterBlurTests.OverBudget(),"image/png"));
        var result=Assert.IsType<FileContentResult>(executed.Result);using var image=SKBitmap.Decode(result.FileContents);
        for(int y=0;y<image.Height;y+=97) for(int x=0;x<image.Width;x+=97) Assert.InRange(image.GetPixel(x,y).Red,(byte)14,(byte)18);
        Private(http);
    }
    // Jellyfin serves the item's current image whatever `tag` says (the tag only sets cache headers),
    // so a new tag is a cache hit; a changed image is not. The render is keyed on the bytes served.
    [Fact]
    public async Task A_made_up_tag_is_served_from_the_cache_and_a_changed_image_is_not()
    {
        using var f=new Fixture();
        f.Movie.ImageInfos=[new ItemImageInfo{Path="/art/poster.jpg",Type=MediaBrowser.Model.Entities.ImageType.Primary,DateModified=new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc)}];
        var(first,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(),"image/png"),query:"?tag=real");
        var cached=Assert.IsType<FileContentResult>(first.Result).FileContents;
        foreach(var tag in new[]{"made-up-1","made-up-2"})
        {
            var(again,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(),"image/png"),query:"?tag="+tag);
            Assert.Same(cached,Assert.IsType<FileContentResult>(again.Result).FileContents);
        }
        f.Movie.ImageInfos[0].DateModified=new DateTime(2026,2,1,0,0,0,DateTimeKind.Utc);
        var(changed,_)=await f.Run(new FileContentResult(PosterBlurTests.Source(inverse:true),"image/png"),query:"?tag=real");
        Assert.NotSame(cached,Assert.IsType<FileContentResult>(changed.Result).FileContents);
    }
    private sealed class EndlessStream(long length) : Stream
    {
        public long Served;
        public override bool CanRead=>true; public override bool CanSeek=>false; public override bool CanWrite=>false;
        public override long Length=>throw new NotSupportedException(); public override long Position{get=>Served;set=>throw new NotSupportedException();}
        public override int Read(byte[] buffer,int offset,int count)=>Read(buffer.AsSpan(offset,count));
        public override int Read(Span<byte> buffer){var n=(int)Math.Min(buffer.Length,length-Served);buffer[..n].Clear();Served+=n;return n;}
        public override ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken token=default)=>ValueTask.FromResult(Read(buffer.Span));
        public override Task<int> ReadAsync(byte[] buffer,int offset,int count,CancellationToken token)=>Task.FromResult(Read(buffer,offset,count));
        public override void Flush(){} public override long Seek(long offset,SeekOrigin origin)=>throw new NotSupportedException();
        public override void SetLength(long value)=>throw new NotSupportedException(); public override void Write(byte[] buffer,int offset,int count)=>throw new NotSupportedException();
    }
    [Fact]
    public async Task A_source_over_the_byte_cap_is_not_read_to_its_end_and_gets_a_placeholder()
    {
        using var f=new Fixture();var stream=new EndlessStream(ImageBlurService.MaxSourceBytes+16*1024*1024);
        var(executed,http)=await f.Run(new FileStreamResult(stream,"image/png"));
        Assert.True(stream.Served<=ImageBlurService.MaxSourceBytes+1024*1024,$"read {stream.Served} bytes");
        var result=Assert.IsType<FileContentResult>(executed.Result);using var image=SKBitmap.Decode(result.FileContents);Assert.NotNull(image);Private(http);
    }
    private sealed class Gauge
    {
        public int Active,Max;
        public readonly TaskCompletionSource Open=new(TaskCreationOptions.RunContinuationsAsynchronously);
        public void Enter(){var now=Interlocked.Increment(ref Active);int seen;while((seen=Volatile.Read(ref Max))<now&&Interlocked.CompareExchange(ref Max,now,seen)!=seen){}}
        public void Exit()=>Interlocked.Decrement(ref Active);
    }
    // Counts the requests reading their image at once; each waits for the gauge to open.
    private sealed class HeldStream(byte[] bytes,Gauge gauge) : MemoryStream(bytes)
    {
        private bool entered;
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken token=default)
        {
            if(!entered){entered=true;gauge.Enter();await gauge.Open.Task;}
            var read=await base.ReadAsync(buffer,token);if(read==0) gauge.Exit();return read;
        }
    }
    [Fact]
    public async Task Only_a_few_protected_images_are_read_and_decoded_at_once()
    {
        using var f=new Fixture();var gauge=new Gauge();
        // Each call comes back only once its request waits: for the gauge inside its read, or for its turn to
        // read. So every request has gone as far as it can before any may finish.
        var runs=Enumerable.Range(0,6).Select(_=>f.Run(new FileStreamResult(new HeldStream(PosterBlurTests.Source(),gauge),"image/png"))).ToArray();
        Assert.All(runs,r=>Assert.False(r.IsCompleted));
        Assert.Equal(ImageBlurService.MaxConcurrentDecodes,gauge.Active);
        gauge.Open.SetResult();
        var results=await Task.WhenAll(runs);
        Assert.All(results,r=>Assert.IsType<FileContentResult>(r.Executed.Result));
        Assert.InRange(gauge.Max,1,ImageBlurService.MaxConcurrentDecodes);
    }

    [Fact]
    public async Task Replaced_stream_result_disposes_original_stream()
    {
        using var f=new Fixture();using var stream=new MemoryStream(PosterBlurTests.Source());
        var(executed,_)=await f.Run(new FileStreamResult(stream,"image/png"));
        Assert.IsType<FileContentResult>(executed.Result);
        Assert.False(stream.CanRead);
    }

    [Fact]
    public async Task Unreplaced_stream_result_retains_mvc_ownership()
    {
        using var f=new Fixture();using var stream=new MemoryStream(PosterBlurTests.Source());var original=new FileStreamResult(stream,"image/png");
        var(executed,_)=await f.Run(original,method:"HEAD");Assert.Same(original,executed.Result);Assert.True(stream.CanRead);
    }
    // An empty stream is replaced like a file that reads as nothing, so the filter closes it.
    [Fact]
    public async Task Replaced_empty_stream_is_closed()
    {
        using var f=new Fixture();using var stream=new MemoryStream();var original=new FileStreamResult(stream,"image/png");
        var(executed,_)=await f.Run(original);Assert.NotSame(original,executed.Result);Assert.False(stream.CanRead);
    }

    // The viewer used to be read from the database for every guarded image. Episode and movie images
    // need only the viewer's identity (GetUserData reads its id), so a viewer that exists is read once
    // and kept.
    [Fact]
    public async Task Guarded_episode_and_movie_images_keep_the_viewer()
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();
        foreach(var item in new[]{f.Episode.Id,f.Episode.Id,f.Movie.Id,f.Movie.Id})
        {
            var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:item);Protected(bytes,executed,http);
        }
        // Each image still reads its own watched state.
        f.UserData.Verify(u=>u.GetUserData(f.User,f.Episode),Times.Exactly(2));f.UserData.Verify(u=>u.GetUserData(f.User,f.Movie),Times.Exactly(2));
        f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Once);
        // A watched episode passes through on the next request, read through the same kept identity.
        f.UserData.Setup(u=>u.GetUserData(f.User,f.Episode)).Returns(new UserItemData{Key="episode",Played=true});
        var original=new FileContentResult(bytes,"image/png");var(watched,watchedHttp)=await f.Run(original,item:f.Episode.Id);
        Assert.Same(original,watched.Result);Private(watchedHttp);f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Once);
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

    // Which seasons are started depends on the viewer's parental limits, so each season poster reads those fresh, and
    // the whole viewer only to read their progress again.
    [Fact]
    public async Task Season_posters_read_what_limits_the_viewer_fresh_and_the_whole_viewer_only_with_their_progress()
    {
        using var f=new Fixture();var bytes=PosterBlurTests.Source();f.Progress.Limited=_=>f.User;
        var season=new Season{Id=Guid.NewGuid(),SeriesId=f.Episode.SeriesId,IndexNumber=2};f.Library.Setup(l=>l.GetItemById(season.Id)).Returns(season);
        for(var request=1;request<=3;request++)
        {
            var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:season.Id);Protected(bytes,executed,http);
            // Whether they exist, kept, and for their progress, kept too.
            f.Users.Verify(u=>u.GetUserById(f.UserId),Times.Exactly(2));
            Assert.Equal(request,f.Progress.LimitReads);Assert.Single(f.Progress.Reads);
        }
        f.User.MaxParentalRatingScore=10;
        var(limited,limitedHttp)=await f.Run(new FileContentResult(bytes,"image/png"),item:season.Id);Protected(bytes,limited,limitedHttp);
        Assert.Equal(2,f.Progress.Reads.Count);
        // The viewer is gone. Until Jellyfin says so their guard stays, then the image passes untouched, as an episode's does.
        f.Progress.Limited=_=>null;f.Users.Setup(u=>u.GetUserById(f.UserId)).Returns((User?)null);
        var(gone,goneHttp)=await f.Run(new FileContentResult(bytes,"image/png"),item:season.Id);Protected(bytes,gone,goneHttp);
        f.Identities.Invalidate();
        var original=new FileContentResult(bytes,"image/png");var(after,afterHttp)=await f.Run(original,item:season.Id);
        Assert.Same(original,after.Result);Assert.Equal("original",afterHttp.Response.Headers.ETag.ToString());
        Assert.False(afterHttp.Items.ContainsKey(SpoilerBlurImageFilter.NoStoreHttpContextItem));
    }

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

    // Render cache keys (hide-mode parent art and blurred renders).
    private static FileContentResult Png(int width,int height,bool inverse=false)=>new(PosterBlurTests.Source(width,height,inverse),"image/png");
    private static byte[] Output(ActionExecutedContext executed)=>Assert.IsType<FileContentResult>(executed.Result).FileContents;
    private static int Width(ActionExecutedContext executed){using var image=SKBitmap.Decode(Output(executed));return image.Width;}
    // Solid-colour PNG stored without compression, so one size always encodes to the same length whatever the colour.
    private static byte[] Solid(SKColor color,int width=160,int height=90)
    {
        using var bitmap=new SKBitmap(width,height);bitmap.Erase(color);using var pixmap=bitmap.PeekPixels();
        using var data=pixmap.Encode(new SKPngEncoderOptions(SKPngEncoderFilterFlags.NoFilters,0));Assert.NotNull(data);return data.ToArray();
    }
    // The output is the given parent colour (not the checkerboard original) at the given size.
    private static void ShowsParent(SKColor color,ActionExecutedContext executed,int width,int height)
    {
        using var image=SKBitmap.Decode(Output(executed));Assert.Equal(width,image.Width);Assert.Equal(height,image.Height);
        var(red,blue)=(image.Pixels.Average(p=>(double)p.Red),image.Pixels.Average(p=>(double)p.Blue));
        Assert.True(color==SKColors.Blue?blue>200&&red<60:red>200&&blue<60,$"mean red {red}, blue {blue} is not {color}");
    }
    // What a fresh blur of these bytes at the fixture's intensity renders: the filter's output when nothing cached applies.
    private static byte[] FreshBlur(Fixture f,byte[] bytes)=>new ImageBlurService(f.Plugin.Core.Logger).Blur(bytes,f.Plugin.Plugin.Configuration.SpoilerBlurIntensity,null)!;
    private static void SetReadable(string path,bool readable)
    {
        if(!OperatingSystem.IsWindows()) File.SetUnixFileMode(path,readable?UnixFileMode.UserRead|UnixFileMode.UserWrite:UnixFileMode.None);
    }
    private static void Overwrite(string path,byte[] bytes,bool keepIdentity)
    {
        var modified=File.GetLastWriteTimeUtc(path);File.WriteAllBytes(path,bytes);File.SetLastWriteTimeUtc(path,keepIdentity?modified:modified.AddMinutes(1));
    }
    private static UserSpoilerBlur GuardingSeries(Guid seriesId){var state=new UserSpoilerBlur();state.Series[seriesId.ToString("N")]=new();return state;}
    private static UserSpoilerBlur GuardingMovie(Guid movieId){var state=new UserSpoilerBlur();state.Movies[movieId.ToString("N")]=new();return state;}

    // Hide mode (the default): an unwatched episode's image, scene and trickplay surfaces show the series backdrop at the original's size.
    [Theory]
    [InlineData("Primary",96,54)][InlineData("Thumb",64,36)][InlineData("Chapter",120,68)]
    public async Task Hide_mode_episode_images_show_the_series_backdrop_at_the_originals_size(string type,int width,int height)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var(executed,http)=await f.Run(Png(width,height),type,item:f.Episode.Id);ShowsParent(SKColors.Blue,executed,width,height);Private(http,type=="Chapter");
        var(tile,tileHttp)=await f.RunTrickplay(Png(320,180),f.Episode.Id);ShowsParent(SKColors.Blue,tile,320,180);Private(tileHttp);
    }
    // Jellyfin lists a new file before it has read it in; until then only its folder says which series it belongs to.
    [Fact]
    public async Task A_new_episode_without_its_series_yet_shows_the_series_backdrop()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var episode=f.AddEpisode();(episode.ParentId,episode.SeriesId,episode.ParentIndexNumber,episode.IndexNumber)=(episode.SeriesId,Guid.Empty,null,null);
        var(executed,http)=await f.Run(Png(96,54),item:episode.Id);ShowsParent(SKColors.Blue,executed,96,54);Private(http);
    }
    // Missing, deleted or empty parent art still falls back to a blur of the original.
    [Theory]
    [InlineData("no-series")][InlineData("deleted")][InlineData("empty")]
    public async Task Hide_mode_without_usable_series_backdrop_falls_back_to_blur(string kind)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";
        if(kind!="no-series") { var path=f.AddSeriesBackdrop(Solid(SKColors.Blue)); if(kind=="deleted") File.Delete(path); else File.WriteAllBytes(path,[]); }
        var bytes=PosterBlurTests.Source();var(executed,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:f.Episode.Id);Blurred(bytes,Output(executed));Private(http);
    }
    // One shared render must still keep every request's own size.
    [Fact]
    public async Task Hide_mode_parent_art_keeps_each_requests_size()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";f.AddSeriesBackdrop(Solid(SKColors.Blue));var other=f.AddEpisode();
        var(a,_)=await f.Run(Png(96,54),item:f.Episode.Id);var(b,_)=await f.Run(Png(64,36),item:other.Id);var(c,_)=await f.Run(Png(96,54),item:f.Episode.Id,query:"?fillWidth=96");
        ShowsParent(SKColors.Blue,a,96,54);ShowsParent(SKColors.Blue,b,64,36);ShowsParent(SKColors.Blue,c,96,54);
    }
    // The render depends only on the backdrop and the size, so other episodes, other users (whatever JE decorations their tags
    // carry) and trickplay sheets of that size reuse it without reading the backdrop again. The backdrop is rewritten in place
    // with its length and modification time kept only so a fresh read would show.
    [Fact]
    public async Task Hide_mode_parent_art_is_shared_across_episodes_users_and_tiles_without_rereading_the_backdrop()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";var path=f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var other=f.AddEpisode();var viewer=f.AddUser(GuardingSeries(f.Episode.SeriesId));
        var(first,_)=await f.Run(Png(96,54),item:f.Episode.Id,query:"?tag=sb-1111aaaa-0123abcd-jeu0123456789ab&fillWidth=96");
        ShowsParent(SKColors.Blue,first,96,54);
        var red=Solid(SKColors.Red);Assert.Equal(new FileInfo(path).Length,red.Length);Overwrite(path,red,keepIdentity:true);
        var(second,http)=await f.Run(Png(96,54,inverse:true),item:other.Id,viewer:viewer,query:"?tag=sb-2222bbbb-fedcba98-jeuba9876543210&fillWidth=96&quality=90");
        Assert.Same(Output(first),Output(second));Private(http);
        var(tile,_)=await f.RunTrickplay(Png(96,54),other.Id,args:new Dictionary<string,object?>{{"index",7}});Assert.Same(Output(first),Output(tile));
    }
    // A replaced parent image (new modification time) is used on the next request instead of the earlier render.
    [Fact]
    public async Task Hide_mode_parent_art_follows_a_replaced_series_backdrop()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";var path=f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var(first,_)=await f.Run(Png(96,54),item:f.Episode.Id);ShowsParent(SKColors.Blue,first,96,54);
        Overwrite(path,Solid(SKColors.Red),keepIdentity:false);
        var(second,_)=await f.Run(Png(96,54),item:f.Episode.Id);ShowsParent(SKColors.Red,second,96,54);
    }
    // A miss reads the backdrop only while it is still the version (length and modification time) its cache key names. When an
    // image update replaces it between that check and the read, the request shows the new image, as a plain read of the file
    // did, and the render is cached under the new version only: the original restored with its old length and time is read
    // again instead of answering with the replacement.
    [Fact]
    public async Task Hide_mode_parent_art_replaced_between_check_and_read_is_cached_under_its_own_version()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";var blue=Solid(SKColors.Blue);var path=f.AddSeriesBackdrop(blue);
        var modified=File.GetLastWriteTimeUtc(path);var red=Solid(SKColors.Red);Assert.Equal(blue.Length,red.Length);
        f.Filter.BeforeParentReadForTest=p=>{f.Filter.BeforeParentReadForTest=null;Overwrite(p,red,keepIdentity:false);};
        var(replaced,http)=await f.Run(Png(96,54),item:f.Episode.Id);ShowsParent(SKColors.Red,replaced,96,54);Private(http);
        File.WriteAllBytes(path,blue);File.SetLastWriteTimeUtc(path,modified);
        var(restored,_)=await f.Run(Png(96,54),item:f.Episode.Id);ShowsParent(SKColors.Blue,restored,96,54);
        var(again,_)=await f.Run(Png(96,54,inverse:true),item:f.Episode.Id);Assert.Same(Output(restored),Output(again));
    }
    // A repeated request for the same original (a trickplay sheet the scrubber loads again, a full-size image) finds its
    // cached parent art, and so does another original of that size (only the original's header is read).
    [Fact]
    public async Task Hide_mode_repeated_original_finds_its_cached_parent_art()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var sheet=PosterBlurTests.Source(320,180);
        var(first,_)=await f.RunTrickplay(new FileContentResult(sheet,"image/png"),f.Episode.Id);ShowsParent(SKColors.Blue,first,320,180);
        var(again,http)=await f.RunTrickplay(new FileContentResult(sheet.ToArray(),"image/png"),f.Episode.Id);Assert.Same(Output(first),Output(again));Private(http);
        var(other,_)=await f.RunTrickplay(Png(320,180,inverse:true),f.Episode.Id,args:new Dictionary<string,object?>{{"index",1}});Assert.Same(Output(first),Output(other));
    }
    // The backdrop is opened on every request, as reading it was before there was a cache to check first: while it can't be
    // opened (Jellyfin holds it while saving a new image, or the server lost read access) the request falls back to blur even
    // though a render of it is cached, and the cached render is used again once it can be opened.
    [Theory]
    [InlineData("locked")][InlineData("unreadable")]
    public async Task Hide_mode_parent_art_that_cannot_be_opened_falls_back_to_blur_even_when_cached(string kind)
    {
        // Permissions don't apply to a privileged process, and Windows has no Unix modes; the locked case still runs there.
        if(kind=="unreadable"&&(OperatingSystem.IsWindows()||Environment.IsPrivilegedProcess)) return;
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";var path=f.AddSeriesBackdrop(Solid(SKColors.Blue));
        var(first,_)=await f.Run(Png(96,54),item:f.Episode.Id);ShowsParent(SKColors.Blue,first,96,54);
        var bytes=PosterBlurTests.Source(96,54);
        if(kind=="locked")
        {
            using var saving=new FileStream(path,FileMode.Open,FileAccess.ReadWrite,FileShare.None);
            var(locked,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:f.Episode.Id);Assert.Equal(FreshBlur(f,bytes),Output(locked));Private(http);
        }
        else
        {
            SetReadable(path,false);
            try { var(denied,http)=await f.Run(new FileContentResult(bytes,"image/png"),item:f.Episode.Id);Assert.Equal(FreshBlur(f,bytes),Output(denied));Private(http); }
            finally { SetReadable(path,true); }
        }
        var(again,_)=await f.Run(Png(96,54),item:f.Episode.Id);Assert.Same(Output(first),Output(again));
    }
    // A collection-only movie's parent is picked from the requesting user's own opted-in collections: two users opting into
    // different collections of the same movie each see their own collection's art, never the other's cached render.
    [Fact]
    public async Task Hide_mode_collection_art_stays_per_users_collection()
    {
        using var f=new Fixture(guarded:false);f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";
        var movie=new Movie{Id=Guid.NewGuid()};f.Library.Setup(l=>l.GetItemById(movie.Id)).Returns(movie);
        var blue=f.AddCollection(Solid(SKColors.Blue),movie);var red=f.AddCollection(Solid(SKColors.Red),movie);
        var own=new UserSpoilerBlur();own.Collections[blue.Id.ToString("N")]=new();f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString("N"),"spoilerblur.json",own);SpoilerUserResolver.InvalidateUser(f.UserId.ToString("N"));
        var otherState=new UserSpoilerBlur();otherState.Collections[red.Id.ToString("N")]=new();var other=f.AddUser(otherState);
        var(mine,_)=await f.Run(Png(60,90),item:movie.Id);var(theirs,_)=await f.Run(Png(60,90),item:movie.Id,viewer:other);
        ShowsParent(SKColors.Blue,mine,60,90);ShowsParent(SKColors.Red,theirs,60,90);
    }
    // An S2+ season with nothing watched shows the series Primary, and an episode the series Backdrop, even when both
    // originals have the same size and whichever is requested first.
    [Fact]
    public async Task Hide_mode_season_poster_shows_the_series_primary_and_its_episodes_the_backdrop()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";f.AddSeriesBackdrop(Solid(SKColors.Blue),primary:Solid(SKColors.Red,60,90));
        var season=f.AddSeason(2);
        var(poster,http)=await f.Run(Png(60,90),item:season.Id);ShowsParent(SKColors.Red,poster,60,90);Private(http);
        var(episode,_)=await f.Run(Png(60,90),item:f.Episode.Id);ShowsParent(SKColors.Blue,episode,60,90);
        var(again,_)=await f.Run(Png(60,90),item:season.Id);ShowsParent(SKColors.Red,again,60,90);
    }
    // Blur output is Blur(Jellyfin's bytes, intensity), and Jellyfin's bytes don't depend on who asks, so users share the render
    // of identical bytes whatever JE decorations their tags carry (cache-bust prefix, poster-tag variant, per-user marker),
    // whether the tag comes from the query or from bound arguments. Other bytes, or another intensity, is another render.
    [Fact]
    public async Task Blurred_renders_are_shared_across_users_and_tag_decorations_of_identical_bytes()
    {
        using var f=new Fixture();var viewer=f.AddUser(GuardingMovie(f.Movie.Id));
        var(first,_)=await f.Run(Png(64,32),query:"?tag=sb-1111aaaa-0123abcd-jet0123456789abcdef0123456-jeu0123456789ab&maxWidth=64");
        var(second,http)=await f.Run(Png(64,32),viewer:viewer,args:new Dictionary<string,object?>{{"tag","sb-2222bbbb-0123abcd-jeuba9876543210"},{"maxWidth",64}},query:"?tag=sb-2222bbbb-0123abcd-jeuba9876543210&maxWidth=64");
        Assert.Same(Output(first),Output(second));Private(http);
        var(other,_)=await f.Run(Png(32,16),viewer:viewer,query:"?tag=sb-2222bbbb-0123abcd-jeuba9876543210&maxWidth=64");Assert.Equal(32,Width(other));
        f.Plugin.Plugin.Configuration.SpoilerBlurIntensity=10;var bytes=PosterBlurTests.Source(64,32);
        var(intensity,_)=await f.Run(new FileContentResult(bytes,"image/png"),query:"?tag=0123abcd&maxWidth=64");Assert.Equal(FreshBlur(f,bytes),Output(intensity));
    }
    // A blur or stock card is cached under a digest of the bytes Jellyfin served, so it always matches the bytes the request
    // read. Jellyfin encodes a new resized image in place, into the file it serves, and serves that path to requests that
    // arrive meanwhile: a read of a half-written file must not hand its render to the next user once the file is whole. A
    // file rewritten with its length and modification time kept, or another format Jellyfin negotiated for an identical
    // request, also gets a render of its own bytes, while identical bytes are shared across users.
    [Theory]
    [InlineData("blur")][InlineData("hide")]
    public async Task Blurred_renders_follow_the_bytes_jellyfin_served(string mode)
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode=mode;var viewer=f.AddUser(GuardingMovie(f.Movie.Id));
        var path=Path.Combine(f.Plugin.Core.Root,"resized.png");var(blue,red)=(Solid(SKColors.Blue,64,32),Solid(SKColors.Red,64,32));
        Task<(ActionExecutedContext Executed,DefaultHttpContext Http)> Get(string file,string type,Guid? user=null)
            => f.Run(new PhysicalFileResult(file,type),viewer:user,query:user==null?"?tag=sb-1111aaaa-0123abcd-jeu0123456789ab&maxWidth=64":"?tag=sb-2222bbbb-0123abcd-jeuba9876543210&maxWidth=64");
        File.WriteAllBytes(path,blue[..(blue.Length/2)]);
        var(partial,http)=await Get(path,"image/png");Private(http);
        File.WriteAllBytes(path,blue);
        var(whole,_)=await Get(path,"image/png",viewer);Assert.Equal(FreshBlur(f,blue),Output(whole));Assert.NotEqual(Output(partial),Output(whole));
        var(shared,_)=await Get(path,"image/png");Assert.Same(Output(whole),Output(shared));
        Overwrite(path,red,keepIdentity:true);
        var(rewritten,_)=await Get(path,"image/png",viewer);Assert.Equal(FreshBlur(f,red),Output(rewritten));
        using var bitmap=new SKBitmap(64,32);bitmap.Erase(SKColors.Blue);using var image=SKImage.FromBitmap(bitmap);using var encoded=image.Encode(SKEncodedImageFormat.Webp,90);
        var webp=encoded.ToArray();var webpPath=Path.Combine(f.Plugin.Core.Root,"resized.webp");File.WriteAllBytes(webpPath,webp);
        var(negotiated,_)=await Get(webpPath,"image/webp",viewer);Assert.Equal(FreshBlur(f,webp),Output(negotiated));
    }
    // A stock card (hide mode's last step when the blur fails) is not cached, as in blur mode: the render key is shared by every
    // user who gets these bytes, so a card cached after a passing failure would stand in for their blur.
    [Fact]
    public async Task Hide_mode_stock_card_is_not_cached_under_the_shared_key()
    {
        using var f=new Fixture();f.Plugin.Plugin.Configuration.SpoilerBlurMode="hide";var viewer=f.AddUser(GuardingMovie(f.Movie.Id));
        var(first,http)=await f.Run(new FileContentResult([1,2,3],"image/png"));var(second,_)=await f.Run(new FileContentResult([1,2,3],"image/png"),viewer:viewer);
        Assert.Equal(Output(first),Output(second));Assert.NotSame(Output(first),Output(second));Private(http);
    }
    // Every argument that shapes Jellyfin's bytes keeps its own render, because it changes those bytes: query-bound indicators,
    // blur and colours, GetItemImage2's route-bound size and tag, and a trickplay sheet's media source. A shared entry must never
    // hand one user's progress overlay, or another size or version, to someone else.
    [Theory]
    [InlineData("?percentPlayed=10","?percentPlayed=50")][InlineData("?unplayedCount=1","?unplayedCount=2")][InlineData("?blur=5","?blur=10")]
    [InlineData("?backgroundColor=000000","?backgroundColor=ffffff")][InlineData("?foregroundLayer=a","?foregroundLayer=b")][InlineData("?percentPlayed=10","")]
    public async Task Output_shaping_query_arguments_keep_their_own_render(string a,string b)
    {
        using var f=new Fixture();var(first,_)=await f.Run(Png(64,32),query:a);var(second,_)=await f.Run(Png(32,16),query:b);
        Assert.Equal(64,Width(first));Assert.Equal(32,Width(second));
    }
    [Fact]
    public async Task Route_bound_and_trickplay_arguments_keep_their_own_render()
    {
        using var f=new Fixture();
        static Dictionary<string,object?> Route(int size,string tag)=>new(){{"maxWidth",size},{"maxHeight",size},{"tag",tag},{"format",MediaBrowser.Model.Drawing.ImageFormat.Jpg},{"percentPlayed",0d},{"unplayedCount",0}};
        var(a,_)=await f.Run(Png(64,32),action:"GetItemImage2",args:Route(64,"0123abcd"));var(b,_)=await f.Run(Png(32,16),action:"GetItemImage2",args:Route(32,"0123abcd"));
        var(c,_)=await f.Run(Png(48,24),action:"GetItemImage2",args:Route(64,"feedbeef"));
        Assert.Equal(64,Width(a));Assert.Equal(32,Width(b));Assert.Equal(48,Width(c));
        var(tileA,_)=await f.RunTrickplay(Png(64,32),f.Episode.Id,args:new Dictionary<string,object?>{{"mediaSourceId",Guid.NewGuid()}});
        var(tileB,_)=await f.RunTrickplay(Png(32,16),f.Episode.Id,args:new Dictionary<string,object?>{{"mediaSourceId",Guid.NewGuid()}});
        var(tileC,_)=await f.RunTrickplay(Png(48,24),f.Episode.Id,args:new Dictionary<string,object?>{{"index",1}});
        Assert.Equal(64,Width(tileA));Assert.Equal(32,Width(tileB));Assert.Equal(48,Width(tileC));
    }
}
