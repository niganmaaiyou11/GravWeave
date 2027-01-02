using System;
using System.IO;
using System.Collections.Generic;
using System.Text;
using System.Windows.Forms;
using System.Text.RegularExpressions;

partial class Desktop {
    // The renderer holds a one-session ticket, never a writable directory path.
    string exportFolder, exportTicket;
    string SelectBatchFolder(){
        using(var picker=new FolderBrowserDialog()){
            picker.Description=uiEnglish?"Select the destination for this batch":"选择本批次的输出目录";
            if(Directory.Exists(Preference("workspacePath")))picker.SelectedPath=Preference("workspacePath");
            if(picker.ShowDialog(this)!=DialogResult.OK)return null;
            exportFolder=Path.GetFullPath(picker.SelectedPath);
            exportTicket=Guid.NewGuid().ToString("N");
            return exportTicket;
        }
    }
    object SaveBatchFile(Dictionary<string,object> msg){
        if(exportTicket==null||!String.Equals(exportTicket,msg["ticket"] as string,StringComparison.Ordinal))
            throw new IOException("导出会话已过期，请重新选择目录");
        string name=msg["name"] as string, data=msg["data"] as string;
        if(String.IsNullOrEmpty(name)||name.Length>180||!Regex.IsMatch(name,@"\AGW_[\p{L}\p{N}._-]+\.(dat|txt|csv|json)\z")||
           String.IsNullOrEmpty(data)||data.Length>16000000)throw new IOException("批量输出文件名或数据无效");
        string overwrite=msg.ContainsKey("overwrite")&&msg["overwrite"]!=null?msg["overwrite"] as string:"ask";
        if(String.IsNullOrEmpty(overwrite))overwrite="ask";
        if(overwrite!="ask"&&overwrite!="overwrite"&&overwrite!="skip")
            throw new IOException("批量覆盖策略无效");
        if(String.IsNullOrEmpty(exportFolder)||!Directory.Exists(exportFolder))
            throw new IOException("输出目录已失效或被移除，请重新选择目录");
        string path=Path.Combine(exportFolder,name);
        if(File.Exists(path)){
            if(overwrite=="skip")return new {status="skipped"};
            if(overwrite=="ask"){
                var answer=MessageBox.Show(this,(uiEnglish?"Replace this result?":"是否覆盖这个结果文件？")+"\n"+path,
                    "GravWeave",MessageBoxButtons.YesNoCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2);
                if(answer!=DialogResult.Yes)return new {status=answer==DialogResult.Cancel?"cancelled":"skipped"};
            }
        }
        var bytes=Encoding.UTF8.GetBytes(data);
        try{
            WriteAtomic(path,bytes);
        }catch(IOException ex){
            if(ex.HResult==unchecked((int)0x80070070)||ex.HResult==unchecked((int)0x80070027))
                throw new IOException((uiEnglish?"Disk full (0x":"磁盘空间不足 (0x")+ex.HResult.ToString("X8")+(uiEnglish?"). Remaining writes paused; saved files are intact.":")，已暂停后续写入；已保存文件不受影响。"),ex.HResult);
            throw;
        }

        using(var sha=System.Security.Cryptography.SHA256.Create()){
            return new {status="saved",path,sha256=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant()};
        }
    }
}
