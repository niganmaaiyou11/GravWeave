using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// All SQL is fixed except integer keys and SHA-256 digests. Payloads are bound as BLOBs.
sealed class ProjectDb:IDisposable {
    const string Native="winsqlite3.dll";
    [DllImport(Native)] static extern int sqlite3_open_v2(byte[] file,out IntPtr db,int flags,IntPtr vfs);
    [DllImport(Native)] static extern int sqlite3_close_v2(IntPtr db);
    [DllImport(Native)] static extern int sqlite3_prepare_v2(IntPtr db,byte[] sql,int n,out IntPtr stmt,IntPtr tail);
    [DllImport(Native)] static extern int sqlite3_step(IntPtr stmt);
    [DllImport(Native)] static extern int sqlite3_finalize(IntPtr stmt);
    [DllImport(Native)] static extern int sqlite3_bind_blob(IntPtr stmt,int i,byte[] bytes,int n,IntPtr destructor);
    [DllImport(Native)] static extern int sqlite3_column_bytes(IntPtr stmt,int i);
    [DllImport(Native)] static extern IntPtr sqlite3_column_blob(IntPtr stmt,int i);
    [DllImport(Native)] static extern int sqlite3_column_int(IntPtr stmt,int i);
    IntPtr db;
    int revision;
    public bool Writing;
    const int Page=4194304;
    static byte[] Bytes(string s){return Encoding.UTF8.GetBytes(s+"\0");}
    static void Check(int status){
        if(status!=0)throw new IOException("工区数据库错误 "+status+"，请检查文件格式、磁盘空间或其他写入窗口");
    }
    void Query(string sql,Action<IntPtr> row=null,byte[] bytes=null){
        IntPtr st;
        Check(sqlite3_prepare_v2(db,Bytes(sql),-1,out st,IntPtr.Zero));
        try{
            if(bytes!=null)Check(sqlite3_bind_blob(st,1,bytes,bytes.Length,new IntPtr(-1)));
            int status;
            while((status=sqlite3_step(st))==100)if(row!=null)row(st);
            if(status!=101)Check(status);
        }finally{sqlite3_finalize(st);}
    }
    static byte[] Blob(IntPtr s,int col){
        int n=sqlite3_column_bytes(s,col);
        if(n<1||n>Page)throw new IOException("无效数据页");
        var data=new byte[n];Marshal.Copy(sqlite3_column_blob(s,col),data,0,n);return data;
    }
    static byte[] Digest(byte[] data){using(var hash=SHA256.Create())return hash.ComputeHash(data);}
    public ProjectDb(string path,bool write){
        bool exists=File.Exists(path);
        Writing=write;
        try{
            Check(sqlite3_open_v2(Bytes(path),out db,write?6:1,IntPtr.Zero));
            Query("PRAGMA trusted_schema=OFF");
            if(exists){
                int code=0;
                Query("PRAGMA application_id",s=>code=sqlite3_column_int(s,0));
                if(code!=1196249137)throw new IOException("非 GMPROJ 工区库，已停止读写");
            }
            if(!write)return;
            Query("PRAGMA journal_mode=WAL");Query("PRAGMA synchronous=FULL");Query("BEGIN IMMEDIATE");
            if(!exists){
                Query("PRAGMA application_id=1196249137");
                Query("CREATE TABLE revisions(id INTEGER PRIMARY KEY, manifest BLOB NOT NULL)");
                Query("CREATE TABLE blocks(hash BLOB PRIMARY KEY, payload BLOB NOT NULL) WITHOUT ROWID");
                Query("CREATE TABLE pages(rev INTEGER,line INTEGER,part INTEGER,page INTEGER,hash BLOB NOT NULL,PRIMARY KEY(rev,line,part,page)) WITHOUT ROWID");
            }
            Query("SELECT coalesce(max(id),0)+1 FROM revisions",s=>revision=sqlite3_column_int(s,0));
        }catch{Dispose();throw;}
    }
    public object List(string path){
        var rows=new List<object>();
        Query("SELECT id,manifest FROM revisions ORDER BY id DESC LIMIT 100",s=>rows.Add(new {path,id=sqlite3_column_int(s,0),meta=Encoding.UTF8.GetString(Blob(s,1))}));
        return rows;
    }
    public void Put(int line,int part,int page,byte[] data){
        if(!Writing||data.Length>Page)throw new IOException("无效写入");
        var id="X'"+BitConverter.ToString(Digest(data)).Replace("-","")+"'";
        Query("INSERT OR IGNORE INTO blocks VALUES("+id+",?)",null,data);
        Query("INSERT INTO pages VALUES("+revision+","+line+","+part+","+page+","+id+")");
    }
    public int Commit(string meta){
        var bytes=Encoding.UTF8.GetBytes(meta);
        if(!Writing||bytes.Length>Page)throw new IOException("索引过大");
        Query("INSERT INTO revisions VALUES("+revision+",?)",null,bytes);
        Query("COMMIT");Writing=false;return revision;
    }
    public byte[] Read(int rev,int line,int part,int page){
        byte[] result=null;
        Query("SELECT b.payload,p.hash FROM pages p JOIN blocks b ON b.hash=p.hash WHERE p.rev="+rev+" AND p.line="+line+" AND p.part="+part+" AND p.page="+page,s=>{
            result=Blob(s,0);
            if(!System.Linq.Enumerable.SequenceEqual(Digest(result),Blob(s,1)))throw new IOException("工区数据页校验失败");
        });
        if(result==null)throw new IOException("工区缺少数据页");
        return result;
    }
    public void Dispose(){if(db!=IntPtr.Zero){sqlite3_close_v2(db);db=IntPtr.Zero;}}
}

partial class Desktop {
    ProjectDb database;
    string dbPath;
    void EndDb(){if(database!=null){database.Dispose();database=null;}}
    object DbAction(string action,Dictionary<string,object> msg){
        if(action=="dbEnd"){EndDb();return null;}
        if(action=="dbStart"){
            if(database!=null)throw new IOException("已有工区库任务正在运行");
            bool write=(bool)msg["write"];
            using(FileDialog dlg=write?(FileDialog)new SaveFileDialog():new OpenFileDialog()){
                dlg.Filter="SQLite 工区库|*.gmproj";dlg.DefaultExt="gmproj";
                if(write){dlg.FileName="workspace.gmproj";((SaveFileDialog)dlg).OverwritePrompt=false;}
                if(!write&&msg.ContainsKey("recent"))dlg.FileName=CheckedRecent((string)msg["recent"]);
                else if(dlg.ShowDialog(this)!=DialogResult.OK)return null;
                if(!Path.GetExtension(dlg.FileName).Equals(".gmproj",StringComparison.OrdinalIgnoreCase))throw new IOException("扩展名必须为 .gmproj");
                dbPath=dlg.FileName;database=new ProjectDb(dbPath,write);if(!write)Remember(dbPath);
                try{return write?(object)true:database.List(dbPath);}catch{EndDb();throw;}
            }
        }
        if(database==null)throw new IOException("数据库会话已结束");
        if(action=="dbCommit"){var id=database.Commit((string)msg["meta"]);Remember(dbPath);return id;}
        int line=Convert.ToInt32(msg["line"]),part=Convert.ToInt32(msg["part"]),page=Convert.ToInt32(msg["page"]);
        if(action=="dbPut"){
            if(transfer==null||transferId!=Convert.ToInt32(msg["ticket"]))throw new IOException("传输过期");
            var tmp=transfer;transfer=null;
            using(tmp)using(var stream=tmp.OpenStream())using(var reader=new BinaryReader(stream)){
                database.Put(line,part,page,reader.ReadBytes((int)tmp.Size));
            }
        }else if(action=="dbRead"){
            var bytes=database.Read(Convert.ToInt32(msg["rev"]),line,part,page);
            var core=browser.CoreWebView2;
            using(var block=core.Environment.CreateSharedBuffer((ulong)bytes.Length)){
                using(var stream=block.OpenStream())stream.Write(bytes,0,bytes.Length);
                core.PostSharedBufferToScript(block,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new {id=msg["id"],dbPage=true}));
            }
        }
        return null;
    }
}
