using Jellyfin.Plugin.JellyfinEnhanced.Services;
using SkiaSharp;
namespace JE.Tests;

public class PosterBlurTests
{
    internal static byte[] Source(int width=96, int height=64, bool inverse=false)
    {
        using var bitmap = new SKBitmap(width,height);
        for(int y=0;y<height;y++) for(int x=0;x<width;x++) bitmap.SetPixel(x,y, ((x/4+y/4)%2==0)^inverse ? SKColors.White : SKColors.Black);
        using var image=SKImage.FromBitmap(bitmap); using var encoded=image.Encode(SKEncodedImageFormat.Png,100); return encoded.ToArray();
    }
    internal static double Contrast(SKBitmap image) { var pixels=image.Pixels; var mean=pixels.Average(p=>(double)p.Red); return pixels.Average(p=>Math.Abs(p.Red-mean)); }
    [Theory]
    [InlineData(1f)][InlineData(15f)][InlineData(100f)]
    public void Blur_reduces_detail_returns_jpeg_and_preserves_dimensions(float sigma)
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var source=Source();
        var result=service.Blur(source,sigma,null); Assert.NotNull(result);
        using var data=SKData.CreateCopy(result); using var codec=SKCodec.Create(data); using var output=SKBitmap.Decode(result);
        Assert.Equal(SKEncodedImageFormat.Jpeg,codec.EncodedFormat); Assert.Equal(96,output.Width); Assert.Equal(64,output.Height);
        using var original=SKBitmap.Decode(source); Assert.True(Contrast(output)<Contrast(original)*.8);
    }
    [Fact]
    public void Blur_clamps_sigma_and_rejects_corrupt_inputs()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var source=Source();
        Assert.Equal(service.Blur(source,1,null),service.Blur(source,-20,null));
        Assert.Equal(service.Blur(source,100,null),service.Blur(source,1000,null));
        Assert.Null(service.Blur([],40,null)); Assert.Null(service.Blur([1,2,3],40,null));
        Assert.Null(service.ResizeToMatch([],source,null)); Assert.Null(service.ResizeToMatch([1,2,3],source,null));
    }
    [Fact]
    public void Stock_card_hides_all_pixels_even_for_corrupt_input_and_fallback_is_decodable()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger);
        using var output=SKBitmap.Decode(service.StockCard(Source(),null));
        Assert.Equal(96,output.Width); Assert.Equal(64,output.Height);
        Assert.All(output.Pixels,p=>Assert.InRange(p.Red,14,18));
        using var corrupt=SKBitmap.Decode(service.StockCard([1,2,3],null)); Assert.Equal(600,corrupt.Width); Assert.Equal(900,corrupt.Height);
        using var fallback=SKBitmap.Decode(service.HardcodedFallbackJpeg); Assert.Equal(16,fallback.Width); Assert.Equal(16,fallback.Height);
    }
    [Theory]
    [InlineData(128,32,128,32)][InlineData(2000,100,1920,96)]
    public void Resize_and_blur_bound_output_dimensions(int width,int height,int expectedWidth,int expectedHeight)
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var reference=Source(width,height);
        using var resized=SKBitmap.Decode(service.ResizeToMatch(Source(),reference,null)); Assert.Equal(expectedWidth,resized.Width); Assert.Equal(expectedHeight,resized.Height);
        using var blurred=SKBitmap.Decode(service.Blur(reference,10,null)); Assert.Equal(expectedWidth,blurred.Width); Assert.Equal(expectedHeight,blurred.Height);
        using var stock=SKBitmap.Decode(service.StockCard(reference,null)); Assert.Equal(expectedWidth,stock.Width); Assert.Equal(expectedHeight,stock.Height);
    }
    // The target size is the size a full decode of the reference reports, for every format Jellyfin can serve, and the 600x900
    // default when the reference can't be decoded: unreadable, or a readable header over pixels that don't decode.
    [Theory]
    [InlineData("png",97,55)][InlineData("jpeg",97,55)][InlineData("webp",97,55)][InlineData("corrupt",600,900)][InlineData("corrupt-pixels",600,900)]
    public void Resize_target_size_is_the_size_a_full_decode_of_the_reference_reports(string format,int expectedWidth,int expectedHeight)
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger);
        byte[] reference=[1,2,3];
        if(format!="corrupt")
        {
            using var bitmap=new SKBitmap(97,55); bitmap.Erase(SKColors.Gray); using var image=SKImage.FromBitmap(bitmap);
            using var encoded=image.Encode(format=="jpeg"?SKEncodedImageFormat.Jpeg:format=="webp"?SKEncodedImageFormat.Webp:SKEncodedImageFormat.Png,90); reference=encoded.ToArray();
            if(format=="corrupt-pixels")
            {
                // Break the zlib stream of the first IDAT chunk: the header still reads 97x55, but no pixel decodes.
                var idat=reference.AsSpan().IndexOf("IDAT"u8)+4; reference[idat]=0xFF; reference[idat+1]=0xFF;
                using var data=SKData.CreateCopy(reference); using var codec=SKCodec.Create(data); Assert.Equal((97,55),(codec.Info.Width,codec.Info.Height));
                Assert.Null(SKBitmap.Decode(reference));
            }
            else { using var decoded=SKBitmap.Decode(reference); Assert.Equal((expectedWidth,expectedHeight),(decoded.Width,decoded.Height)); }
        }
        using var resized=SKBitmap.Decode(service.ResizeToMatch(Source(),reference,null)); Assert.Equal((expectedWidth,expectedHeight),(resized.Width,resized.Height));
    }
    // Parent art is cached per (source, target size) and the source is read only on a miss.
    [Fact]
    public void Resize_reads_its_source_only_on_a_miss_and_keys_each_target_size()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var reads=0;
        byte[] Read() { reads++; return Source(); }
        var first=service.ResizeSourceToMatch(Read,Source(64,32),"parent"); Assert.NotNull(first);
        Assert.Same(first,service.ResizeSourceToMatch(Read,Source(64,32,inverse:true),"parent")); Assert.Equal(1,reads);
        using var other=SKBitmap.Decode(service.ResizeSourceToMatch(Read,Source(32,16),"parent")); Assert.Equal((32,16),(other.Width,other.Height)); Assert.Equal(2,reads);
        Assert.NotNull(service.ResizeSourceToMatch(Read,Source(64,32),null)); Assert.NotNull(service.ResizeSourceToMatch(Read,Source(64,32),null)); Assert.Equal(4,reads);
        // An empty or undecodable source is not cached, so the next request reads again.
        Assert.Null(service.ResizeSourceToMatch(()=>[],Source(64,32),"empty")); Assert.Null(service.ResizeSourceToMatch(()=>[1,2,3],Source(64,32),"empty"));
        Assert.NotNull(service.ResizeSourceToMatch(Read,Source(64,32),"empty")); Assert.Equal(5,reads);
    }
    // The target size comes from one full decode per distinct reference bytes: a repeated request for the same original (equal
    // bytes, another array) finds its render without decoding it again. A reference that doesn't decode is probed again each
    // time and gets the 600x900 default.
    [Fact]
    public void Resize_decodes_each_distinct_reference_once()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var decodes=0; service.ReferenceDecodedForTest=()=>decodes++;
        var reference=Source(64,32);
        var first=service.ResizeSourceToMatch(()=>Source(),reference,"parent"); Assert.NotNull(first); Assert.Equal(1,decodes);
        Assert.Same(first,service.ResizeSourceToMatch(()=>Source(),reference.ToArray(),"parent")); Assert.Equal(1,decodes);
        Assert.Same(first,service.ResizeSourceToMatch(()=>Source(),Source(64,32,inverse:true),"parent")); Assert.Equal(2,decodes);
        using var other=SKBitmap.Decode(service.ResizeSourceToMatch(()=>Source(),Source(32,16),"parent")); Assert.Equal((32,16),(other.Width,other.Height)); Assert.Equal(3,decodes);
        for(var i=0;i<2;i++) { using var corrupt=SKBitmap.Decode(service.ResizeSourceToMatch(()=>Source(),[1,2,3],"parent")); Assert.Equal((600,900),(corrupt.Width,corrupt.Height)); }
        Assert.Equal(5,decodes);
    }
    // Requests that miss the same parent art at the same time (a season page loads its cards at once) wait for one read and
    // render. A read that fails reaches every waiting caller and is not kept, so a later request reads again.
    [Fact]
    public async Task Concurrent_misses_share_one_read_and_a_failed_read_is_retried()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var reads=0; var reference=Source(64,32);
        using var release=new ManualResetEventSlim(); using var started=new CountdownEvent(8);
        byte[] Read() { Interlocked.Increment(ref reads); Assert.True(release.Wait(TimeSpan.FromSeconds(30))); return Source(); }
        var callers=Enumerable.Range(0,8).Select(_=>Task.Factory.StartNew(()=>{ started.Signal(); return service.ResizeSourceToMatch(Read,reference,"parent"); },TaskCreationOptions.LongRunning)).ToArray();
        Assert.True(started.Wait(TimeSpan.FromSeconds(30))); await Task.Delay(250); release.Set();
        var results=await Task.WhenAll(callers);
        Assert.Equal(1,reads); Assert.NotNull(results[0]); Assert.All(results,r=>Assert.Same(results[0],r));
        var failing=Enumerable.Range(0,4).Select(_=>Task.Run(()=>service.ResizeSourceToMatch(()=>throw new IOException("locked"),reference,"failing"))).ToArray();
        foreach(var caller in failing) await Assert.ThrowsAsync<IOException>(()=>caller);
        Assert.NotNull(service.ResizeSourceToMatch(Read,reference,"failing")); Assert.Equal(2,reads);
    }
    [Fact]
    public async Task Cached_concurrent_outputs_remain_identical_and_distinct_keys_are_isolated()
    {
        using var f=new CoreFixture(); var service=new ImageBlurService(f.Logger); var source=Source();
        var expected=service.Blur(source,10,"first");
        var results=await Task.WhenAll(Enumerable.Range(0,20).Select(_=>Task.Run(()=>service.Blur(source,10,"first"))));
        Assert.All(results,r=>Assert.Same(expected,r));
        var second=service.Blur(Source(32,16),10,"second"); using var output=SKBitmap.Decode(second); Assert.Equal(32,output.Width);
        Assert.Same(expected,service.Blur(source,10,"first"));
    }
}
