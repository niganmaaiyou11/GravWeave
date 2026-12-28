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
        string path=Path.Combine(exportFolder,name);
        if(File.Exists(path)){
            var answer=MessageBox.Show(this,(uiEnglish?"Replace this result?":"是否覆盖这个结果文件？")+"\n"+path,
                "GravWeave",MessageBoxButtons.YesNoCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2);
            if(answer!=DialogResult.Yes)return new {status=answer==DialogResult.Cancel?"cancelled":"skipped"};
        }
        var bytes=Encoding.UTF8.GetBytes(data);
        WriteAtomic(path,bytes);

        using(var sha=System.Security.Cryptography.SHA256.Create()){
            return new {status="saved",path,sha256=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant()};
        }
    }
}
