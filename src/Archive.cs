using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

partial class Desktop {
    const int MaxArchive = 256 * 1024 * 1024;
    CoreWebView2SharedBuffer transfer;
    int transferId;
    bool savingArchive;
    readonly string recoveryId = Guid.NewGuid().ToString("N");
    // Windows releases the named event when its last owning process exits.
    System.Threading.EventWaitHandle recoveryLease;
    static string LeaseName(string id){return @"Local\GravWeave-Recovery-"+id;}
    static bool IsEditing(string id) {
        try{
            using(var handle=System.Threading.EventWaitHandle.OpenExisting(LeaseName(id)))return true;
        }catch(System.Threading.WaitHandleCannotBeOpenedException){return false;}
        catch(UnauthorizedAccessException){return true;}
    }
    string RecoveryRoot { get { return Path.Combine(home,"Recovery"); } }
    string RecoveryFile { get { return Path.Combine(RecoveryRoot,recoveryId+".gmpz"); } }
    string RecoveryPath(string id) {
        Guid parsed;
        if(!Guid.TryParseExact(id,"N",out parsed))throw new IOException("恢复编号无效");
        string key=parsed.ToString("N");
        if(key!=recoveryId&&IsEditing(key))throw new IOException("该恢复副本仍由其他窗口使用");
        return Path.Combine(RecoveryRoot,key+".gmpz");
    }

    // 只在内存中读取指定条目，不按归档路径解压文件。
    static string PartName(int i) {
        return i==0?"project.json":"db/"+i.ToString("D5",System.Globalization.CultureInfo.InvariantCulture)+".f64";
    }
    static byte[] ReadPart(ZipArchiveEntry entry,int length) {
        if(entry.Length!=length)throw new IOException("工区分片长度不符");
        using(var stream=entry.Open())
        using(var reader=new BinaryReader(stream)){
            var bytes=reader.ReadBytes(length);
            if(bytes.Length!=length||stream.ReadByte()!=-1)throw new IOException("工区分片不完整");
            return bytes;
        }
    }
    static void WriteArchive(Stream stream, Stream input,long total) {
        using(var zip=new ZipArchive(stream,ZipArchiveMode.Create,true))
        using(var hash=SHA256.Create())
        using(var reader=new BinaryReader(input,Encoding.UTF8,true)){
            var digests=new List<byte>();
            int index=0;
            while(total>0){
                int length=reader.ReadInt32();
                total-=4L+length;
                if(total<0||length<=0||index>=8192)throw new IOException("工区分片长度无效");
                byte[] bytes=reader.ReadBytes(length);
                if(bytes.Length!=length)throw new IOException("传输不完整");
                using(var entry=zip.CreateEntry(PartName(index++),CompressionLevel.Fastest).Open())
                    entry.Write(bytes,0,length);
                digests.AddRange(hash.ComputeHash(bytes));
            }
            using(var entry=zip.CreateEntry("checksums.bin").Open())entry.Write(digests.ToArray(),0,digests.Count);
        }
    }
    static void ReadArchive(Stream input,Stream output){
        using(var zip=new ZipArchive(input,ZipArchiveMode.Read,true))
        using(var hash=SHA256.Create())
        using(var writer=new BinaryWriter(output,Encoding.UTF8,true)){
            int n=zip.Entries.Count-1;
            if(n<1||n>8192||zip.Entries[n].FullName!="checksums.bin")throw new IOException("无法识别的 GMPZ 工区");
            var digests=ReadPart(zip.Entries[n],n*32);
            for(int i=0;i<n;i++){
                var item=zip.Entries[i];
                if(item.FullName!=PartName(i)||item.Length<1||item.Length>MaxArchive||
                    output.Position+item.Length+4>MaxArchive)throw new IOException("分片名称或大小无效");
                byte[] bytes=ReadPart(item,(int)item.Length);
                byte[] digest=hash.ComputeHash(bytes);
                for(int j=0;j<32;j++)if(digest[j]!=digests[i*32+j])throw new IOException("工区校验失败："+item.FullName);
                writer.Write(bytes.Length);writer.Write(bytes);
            }
        }
    }
    async Task PostArchive(Stream input,object id,string name) {
        using(var data=new MemoryStream()){
            await Task.Run(()=>ReadArchive(input,data));
            if(IsDisposed)return;
            var core=browser.CoreWebView2;
            using(var block=core.Environment.CreateSharedBuffer((ulong)data.Length)){
                using(var stream=block.OpenStream()){
                    data.Position=0;await data.CopyToAsync(stream);
                }
                core.PostSharedBufferToScript(block,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new {id,name,archive=true}));
            }
        }
    }
    void AllocateTransfer(Dictionary<string,object> msg){
        int size=Convert.ToInt32(msg["size"]);
        if(size<=0||size>MaxArchive)throw new IOException("工区展开后上限为 256 MiB");
        if(savingArchive||transfer!=null)throw new IOException("正在传输工区，请稍后重试");
        var core=browser.CoreWebView2;
        transfer=core.Environment.CreateSharedBuffer((ulong)size);
        transferId=Convert.ToInt32(msg["id"]);
        try{
            core.PostSharedBufferToScript(transfer,CoreWebView2SharedBufferAccess.ReadWrite,
                json.Serialize(new {id=transferId,upload=true}));
        }catch{transfer.Dispose();transfer=null;throw;}
    }
    async Task<string> FinishTransfer(Dictionary<string,object> msg,string action){
        if(transfer==null||Convert.ToInt32(msg["ticket"])!=transferId)throw new IOException("工区传输已过期");
        var block=transfer;transfer=null;
        savingArchive=true;
        try{
            using(block)
            using(var stream=block.OpenStream()){
                if(action=="unpack"){
                    await PostArchive(stream,msg["id"],"import.gmpz");
                    return null;
                }
                if(action=="abandon")return null;
                string path=RecoveryFile;
                if(action=="backup"||action=="editBackup"){
                    if(action=="editBackup"){
                        if(!File.Exists(path))return null;
                        path+=".edit";
                    }
                    Directory.CreateDirectory(RecoveryRoot);
                    if(recoveryLease==null)recoveryLease=new System.Threading.EventWaitHandle(false,
                        System.Threading.EventResetMode.ManualReset,LeaseName(recoveryId));
                }else{
                    using(var dlg=new SaveFileDialog()){
                        dlg.Filter="分片工区 (*.gmpz)|*.gmpz";dlg.DefaultExt="gmpz";
                        dlg.InitialDirectory=Directory.Exists(output)?output:Application.StartupPath;
                        dlg.FileName=Program.ExportName((string)msg["name"]);
                        if(dlg.ShowDialog(this)!=DialogResult.OK)return null;
                        path=dlg.FileName;
                        if(!String.Equals(Path.GetExtension(path),".gmpz",StringComparison.OrdinalIgnoreCase))
                            throw new IOException("请选择 .gmpz 文件");
                    }
                }
                long size=(long)block.Size;
                await Task.Run(()=>WriteFile(path,target=>WriteArchive(target,stream,size)));
                if(action=="pack")Remember(path);
                if(action=="backup")DeleteRecoveryFile(RecoveryFile+".edit");
                return Path.GetFileName(RecoveryFile==path||action=="editBackup"?RecoveryFile:path);
            }
        }finally{savingArchive=false;}
    }
    object RecoveryList(){
        if(!Directory.Exists(RecoveryRoot))return new object[0];
        return new DirectoryInfo(RecoveryRoot).GetFiles("*.gmpz")
            .Where(f=>f.Name.Length==37&&f.Name!=recoveryId+".gmpz"&&!IsEditing(Path.GetFileNameWithoutExtension(f.Name)))
            .Select(f=>{
                var edit=new FileInfo(f.FullName+".edit");
                var date=edit.Exists&&edit.LastWriteTimeUtc>f.LastWriteTimeUtc?edit.LastWriteTime:f.LastWriteTime;
                return new {id=Path.GetFileNameWithoutExtension(f.Name),date=date.ToString("yyyy-MM-dd HH:mm:ss"),size=f.Length+(edit.Exists?edit.Length:0)};
            }).OrderByDescending(f=>f.date).ToArray();
    }
    void ClearRecovery(){
        DeleteRecoveryFile(RecoveryFile);
        DeleteRecoveryFile(RecoveryFile+".edit");
    }
    static void DeleteRecoveryFile(string path){
        try {if(File.Exists(path))File.Delete(path);}
        catch(IOException){}catch(UnauthorizedAccessException){}
    }
}
