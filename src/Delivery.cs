using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;

partial class Desktop {
    static object NativeReport(){
        // Only allowlisted fields leave the native log. Never include free-form exception text.
        var events=new List<object>();
        string dir=Program.DiagLogDir();
        foreach(string name in new[]{"app.log.1","app.log"}){
            var file=new FileInfo(Path.Combine(dir,name));
            if(!file.Exists||file.Length>1048576)continue;
            foreach(string line in File.ReadLines(file.FullName)){
                var m=System.Text.RegularExpressions.Regex.Match(line,@"^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z) \[(info|warning|error|fatal)\] (ui|runtime|task|grid|ipc|webview|action|init|settings|dlOpen|contOpen):");
                if(m.Success)events.Add(new{utc=m.Groups[1].Value,level=m.Groups[2].Value,scope=m.Groups[3].Value});
            }
        }
        return new{os=Environment.OSVersion.Version.ToString(),clr=Environment.Version.ToString(),x64=Environment.Is64BitProcess,
            webView=Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString(),
            failures=events.Skip(Math.Max(0,events.Count-100)).ToArray()};
    }
    static object LatestRelease(){
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        var request=(HttpWebRequest)WebRequest.Create("https://api.github.com/repos/niganmaaiyou11/GravWeave/releases?per_page=20");
        request.UserAgent="GravWeave-UpdateCheck";request.Timeout=12000;request.ReadWriteTimeout=12000;
        request.AllowAutoRedirect=false;request.Method="GET";
        using(var response=(HttpWebResponse)request.GetResponse())
        using(var stream=response.GetResponseStream())
        using(var bytes=new MemoryStream()){
            byte[] b=new byte[8192];int n;
            while((n=stream.Read(b,0,b.Length))>0){
                if(bytes.Length+n>2097152)throw new IOException("发布清单超出大小限制");
                bytes.Write(b,0,n);
            }
            var list=new JavaScriptSerializer().Deserialize<Dictionary<string,object>[]>(Encoding.UTF8.GetString(bytes.ToArray()));
            foreach(var r in list){
                if((bool)r["draft"])continue;
                var tag=(string)r["tag_name"];
                var m=System.Text.RegularExpressions.Regex.Match(tag,@"^v(\d+\.\d+\.\d+)(?:-beta)?$");
                if(!m.Success)continue;
                string name="GravWeave-beta-v"+m.Groups[1].Value+"-win-x64.zip";
                foreach(Dictionary<string,object> item in (System.Collections.IEnumerable)r["assets"]){
                    if((string)item["name"]!=name)continue;
                    string digest=item.ContainsKey("digest")?item["digest"] as string:null;
                    if(digest==null||!System.Text.RegularExpressions.Regex.IsMatch(digest,"^sha256:[a-fA-F0-9]{64}$"))throw new IOException("发布附件缺少可用 SHA-256");
                    var v=new Version(m.Groups[1].Value);
                    return new{tag,name,hash=digest.Substring(7).ToLowerInvariant(),newer=v>new Version(Application.ProductVersion.Replace("beta v","").Split('+')[0])};
                }
            }
        }
        throw new IOException("没有可验证的 Windows x64 发布包");
    }
    async Task<object> CheckArchive(){
        using(var dlg=new OpenFileDialog{Filter="ZIP|*.zip",Title="选择已下载的 GravWeave 便携包"}){
            if(dlg.ShowDialog(this)!=DialogResult.OK)return null;
            return await Task.Run(()=>AssetHash(dlg.FileName));
        }
    }
}