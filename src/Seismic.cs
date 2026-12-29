using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Collections.Generic;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desktop {
    Form sectionWindow;
    async Task OpenSection(string channel) {
        Guid token;
        if(!Guid.TryParseExact(channel,"D",out token))throw new IOException("窗口标识无效");
        string target=Origin+"section.html#"+token;
        if(sectionWindow!=null)sectionWindow.Close();
        {
            try {
                var win=sectionWindow=new Form{Text=uiEnglish?"Seismic section　GravWeave beta v0.2.8":"地震剖面　GravWeave beta v0.2.8",Icon=Icon,Width=1280,Height=840,
                    StartPosition=FormStartPosition.CenterParent,WindowState=FormWindowState.Maximized};
                var web=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=PreferenceColor};
                win.Controls.Add(web);
                win.FormClosed+=(s,e)=>sectionWindow=null;
                RememberWindow(win,"section");
        win.Show(this);
                var env=browser.CoreWebView2.Environment;
                await web.EnsureCoreWebView2Async(env);
                if(win.IsDisposed)return;
                var core=web.CoreWebView2;
                core.Settings.AreHostObjectsAllowed=false;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.IsStatusBarEnabled=false;
                core.NavigationStarting+=(s,e)=>e.Cancel=e.Uri!=target;
                core.NewWindowRequested+=(s,e)=>e.Handled=true;
                core.WindowCloseRequested+=(s,e)=>win.Close();
                core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
                core.WebResourceRequested+=(s,e)=>{
                    string url=e.Request.Uri.Split('#')[0];
                    string key=url.StartsWith(Origin,StringComparison.Ordinal)?url.Substring(Origin.Length):"";
                    e.Response=content.ContainsKey(key)?
                        env.CreateWebResourceResponse(new MemoryStream(DesktopResource(key)),200,"OK","Content-Type: "+content[key]+"\r\nCache-Control: no-store"):
                        env.CreateWebResourceResponse(null,404,"Not Found","");
                };
                core.WebMessageReceived+=(s,e)=>{
                    if(e.Source.Split('#')[0]==Origin+"section.html"&&e.WebMessageAsJson=="{\"type\":\"focusCommands\"}")
                        BeginInvoke((Action)FocusCommands);
                };
                core.Navigate(target);
            }catch(Exception ex){
                if(sectionWindow!=null)sectionWindow.Close();
                throw new IOException(ex.Message);
            }
        }
    }

    readonly Dictionary<string,System.Threading.CancellationTokenSource> hashTasks=new Dictionary<string,System.Threading.CancellationTokenSource>();
    static string AssetHash(string path,System.Threading.CancellationToken cancel=default(System.Threading.CancellationToken)) {
        using(var f=File.OpenRead(path))
        using(var sha=SHA256.Create()){
            byte[] block=new byte[1024*1024];
            int count;
            while((count=f.Read(block,0,block.Length))>0){
                cancel.ThrowIfCancellationRequested();
                sha.TransformBlock(block,0,count,null,0);
            }
            sha.TransformFinalBlock(new byte[0],0,0);
            return BitConverter.ToString(sha.Hash).Replace("-","").ToLowerInvariant();
        }
    }
    // Only user-picked WebView2 file objects can supply source paths.
    async Task<object> PackAssets(string[] paths,string[] hashes) {
        if(paths==null||paths.Length==0||paths.Length!=hashes.Length||paths.Length>256)throw new IOException("请重新选择源文件");
        if(paths.Select(Path.GetFileName).Distinct(StringComparer.OrdinalIgnoreCase).Count()!=paths.Length)
            throw new IOException("迁移包内不能有同名文件");
        using(var dlg=new SaveFileDialog{FileName="workspace-assets.zip",Filter="ZIP|*.zip"}){
            if(dlg.ShowDialog(this)!=DialogResult.OK)return false;
            var target=dlg.FileName;
            if(paths.Contains(target,StringComparer.OrdinalIgnoreCase))throw new IOException("不能覆盖源文件");
            await Task.Run(()=>{
                var tmp=target+"."+Guid.NewGuid().ToString("N")+".tmp";
                try{
                    using(var output=File.Open(tmp,FileMode.CreateNew,FileAccess.Write))
                    using(var zip=new ZipArchive(output,ZipArchiveMode.Create)){
                        var lines=new StringBuilder();
                        for(int j=0;j<paths.Length;j++){
                            string name=Path.GetFileName(paths[j]);
                            using(var f=File.OpenRead(paths[j])){
                                string digest=AssetHash(paths[j]);
                                if(hashes[j]!=digest)throw new IOException("源文件已更改，请重新关联 "+name);
                                using(var dest=zip.CreateEntry("assets/"+name,CompressionLevel.NoCompression).Open())f.CopyTo(dest);
                                lines.AppendLine(digest+"  assets/"+name);
                            }
                        }
                        using(var writer=new StreamWriter(zip.CreateEntry("SHA256SUMS.txt").Open(),new UTF8Encoding(false)))writer.Write(lines.ToString());
                    }
                    if(File.Exists(target))File.Replace(tmp,target,null);else File.Move(tmp,target);
                }finally{if(File.Exists(tmp))File.Delete(tmp);}
            });
            return true;
        }
    }
    readonly object indexLock=new object();
    string IndexRoot(){
        string folder=Preference("cachePath");
        return Path.Combine(String.IsNullOrWhiteSpace(folder)?Path.GetDirectoryName(RecentFile):folder,"GravWeave-TraceIndex-v1");
    }
    object TraceCache(string action,string key,string data,string folder,int quota){
        lock(indexLock){
            if(!Directory.Exists(folder))Directory.CreateDirectory(folder);
            if((File.GetAttributes(folder)&FileAttributes.ReparsePoint)!=0)throw new IOException("缓存目录不支持链接");
            var files=new DirectoryInfo(folder).EnumerateFiles("*.gwi").Where(f=>System.Text.RegularExpressions.Regex.IsMatch(f.Name,"^[a-f0-9]{64}[bl][.]gwi$")).OrderBy(f=>f.LastWriteTimeUtc).ToArray();
            if(action=="clear"){
                foreach(var f in files)f.Delete();
                return files.Length;
            }
            if(!System.Text.RegularExpressions.Regex.IsMatch(key,"^[a-f0-9]{64}[bl]$"))throw new IOException("无效索引");
            string file=Path.Combine(folder,key+".gwi");
            if(action=="indexGet"){
                var info=new FileInfo(file);
                if(!info.Exists||info.Length>12000000||(info.Attributes&FileAttributes.ReparsePoint)!=0)return null;
                return File.ReadAllText(file,Encoding.UTF8);
            }
            var bytes=Encoding.UTF8.GetBytes(data);
            if(bytes.Length>12000000)return false;
            long used=files.Sum(f=>f.Length);
            foreach(var f in files){
                if(used+bytes.Length<=(long)quota*1048576)break;
                used-=f.Length;f.Delete();
            }
            WriteAtomic(file,bytes);
            return true;
        }
    }
}
