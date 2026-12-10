param([string]$Dir, [int]$Index, [string]$Mode='file')
if ($Mode -eq 'file') { $f = (Get-ChildItem -LiteralPath $Dir -File -Filter *.xyz | Sort-Object Name)[$Index]
$File = $f.FullName; $Out = Join-Path $Dir ("c" + $Index); [IO.File]::WriteAllText($Out + ".name", $f.Name, [Text.Encoding]::UTF8) }
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000000b-0000-0000-C000-000000000046")]
public interface IStorage {
  void CreateStream([MarshalAs(UnmanagedType.LPWStr)] string n, uint m, uint r1, uint r2, out IStream s);
  void OpenStream([MarshalAs(UnmanagedType.LPWStr)] string n, IntPtr r1, uint m, uint r2, out IStream s);
  void CreateStorage([MarshalAs(UnmanagedType.LPWStr)] string n, uint m, uint r1, uint r2, out IStorage s);
  void OpenStorage([MarshalAs(UnmanagedType.LPWStr)] string n, IStorage p, uint m, IntPtr ex, uint r, out IStorage s);
  void CopyTo(uint n, IntPtr ex, IntPtr sn, IStorage d);
  void MoveElementTo([MarshalAs(UnmanagedType.LPWStr)] string n, IStorage d, [MarshalAs(UnmanagedType.LPWStr)] string nn, uint f);
  void Commit(uint f);
  void Revert();
  void EnumElements(uint r1, IntPtr r2, uint r3, out IntPtr e);
  void DestroyElement([MarshalAs(UnmanagedType.LPWStr)] string n);
  void RenameElement([MarshalAs(UnmanagedType.LPWStr)] string a, [MarshalAs(UnmanagedType.LPWStr)] string b);
  void SetElementTimes([MarshalAs(UnmanagedType.LPWStr)] string n, IntPtr a, IntPtr b, IntPtr c);
  void SetClass(ref Guid c);
  void SetStateBits(uint a, uint b);
  void Stat(out System.Runtime.InteropServices.ComTypes.STATSTG st, uint f);
}
public static class P {
  [DllImport("ole32.dll")] static extern int OleInitialize(IntPtr p);
  [DllImport("ole32.dll", CharSet=CharSet.Unicode)] static extern int StgCreateDocfile(string n, int mode, int res, out IStorage s);
  [DllImport("ole32.dll", CharSet=CharSet.Unicode)] static extern int OleCreateFromFile(ref Guid clsid, string f, ref Guid iid, uint render, IntPtr fe, IntPtr site, IStorage stg, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  [DllImport("ole32.dll")] static extern int OleConvertIStorageToOLESTREAM(IStorage s, IntPtr os);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint GetF(IntPtr os, IntPtr buf, uint n);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint PutF(IntPtr os, IntPtr buf, uint n);
  static MemoryStream ms = new MemoryStream();
  static uint Put(IntPtr os, IntPtr buf, uint n){ var b=new byte[n]; Marshal.Copy(buf,b,0,(int)n); ms.Write(b,0,(int)n); return n; }
  static uint Get(IntPtr os, IntPtr buf, uint n){ return 0; }

  [DllImport("ole32.dll")] static extern int WriteClassStg(IStorage s, ref Guid c);
  [DllImport("ole32.dll", CharSet=CharSet.Unicode)] static extern int WriteFmtUserTypeStg(IStorage s, short cf, string ut);
  public static string Build(string outPrefix, string clsid, string progUserType, string streamName, byte[] data, string cfName) {
    OleInitialize(IntPtr.Zero);
    string tmp = Path.Combine(Path.GetTempPath(), "pk" + Guid.NewGuid().ToString("N") + ".stg");
    IStorage s; int hr = StgCreateDocfile(tmp, 0x1012, 0, out s); if (hr!=0) return "StgCreate "+hr.ToString("x");
    Guid g = new Guid(clsid); WriteClassStg(s, ref g); WriteFmtUserTypeStg(s, 0, progUserType);
    IStream str; s.CreateStream(streamName, 0x12, 0, 0, out str); str.Write(data, data.Length, IntPtr.Zero);
    s.Commit(0);
    GetF gg = Get; PutF p = Put;
    IntPtr vtbl = Marshal.AllocHGlobal(16); Marshal.WriteIntPtr(vtbl,0,Marshal.GetFunctionPointerForDelegate(gg)); Marshal.WriteIntPtr(vtbl,8,Marshal.GetFunctionPointerForDelegate(p));
    IntPtr os = Marshal.AllocHGlobal(8); Marshal.WriteIntPtr(os,0,vtbl);
    ms = new MemoryStream();
    hr = OleConvertIStorageToOLESTREAM(s, os);
    File.WriteAllBytes(outPrefix+".ole1", ms.ToArray());
    GC.KeepAlive(gg); GC.KeepAlive(p); Marshal.ReleaseComObject(s); try{File.Delete(tmp);}catch{}
    return "conv="+hr.ToString("x")+" ole1="+ms.Length;
  }

  [StructLayout(LayoutKind.Sequential)] public struct STGOPTIONS { public ushort usVersion; public ushort reserved; public uint ulSectorSize; [MarshalAs(UnmanagedType.LPWStr)] public string pwcsTemplateFile; }
  [DllImport("ole32.dll", CharSet=CharSet.Unicode)] static extern int StgCreateStorageEx(string n, int mode, int fmt, int attrs, ref STGOPTIONS o, IntPtr sec, ref Guid riid, out IStorage s);
  public static string Docfile(string path, uint sector, byte[] big, byte[] small) {
    STGOPTIONS o = new STGOPTIONS(); o.usVersion = 1; o.ulSectorSize = sector; Guid iid = new Guid("0000000b-0000-0000-C000-000000000046");
    IStorage s; int hr = StgCreateStorageEx(path, 0x1012, 5, 0, ref o, IntPtr.Zero, ref iid, out s); if (hr!=0) return "create "+hr.ToString("x");
    IStream a; s.CreateStream("Big", 0x12, 0, 0, out a); a.Write(big, big.Length, IntPtr.Zero);
    IStream b; s.CreateStream("Small", 0x12, 0, 0, out b); b.Write(small, small.Length, IntPtr.Zero);
    s.Commit(0); Marshal.ReleaseComObject(a); Marshal.ReleaseComObject(b); Marshal.ReleaseComObject(s); return "ok";
  }
  public static string Run(string outPrefix, string file) {
    int hr = OleInitialize(IntPtr.Zero); 
    string tmp = Path.Combine(Path.GetTempPath(), "pk" + Guid.NewGuid().ToString("N") + ".stg");
    IStorage s; hr = StgCreateDocfile(tmp, 0x1012, 0, out s); if (hr!=0) return "StgCreate "+hr.ToString("x");
    Guid cn = Guid.Empty, iid = new Guid("00000112-0000-0000-C000-000000000046"); object o;
    hr = OleCreateFromFile(ref cn, file, ref iid, 0, IntPtr.Zero, IntPtr.Zero, s, out o);
    if (hr!=0) return "OleCreateFromFile "+hr.ToString("x");
    s.Commit(0);
    // read the Ole10Native stream and the class
    System.Runtime.InteropServices.ComTypes.STATSTG st; s.Stat(out st, 0); string r = "clsid="+st.clsid;
    IStream str; try { s.OpenStream("\u0001Ole10Native", IntPtr.Zero, 0x10, 0, out str); System.Runtime.InteropServices.ComTypes.STATSTG ss; str.Stat(out ss, 1); var buf=new byte[ss.cbSize]; str.Read(buf,(int)ss.cbSize,IntPtr.Zero); File.WriteAllBytes(outPrefix+".native", buf); r += " native="+ss.cbSize; } catch(Exception e){ r += " nonative:"+e.Message; }
    // OLESTREAM
    GetF g = Get; PutF p = Put;
    IntPtr vtbl = Marshal.AllocHGlobal(16); Marshal.WriteIntPtr(vtbl,0,Marshal.GetFunctionPointerForDelegate(g)); Marshal.WriteIntPtr(vtbl,8,Marshal.GetFunctionPointerForDelegate(p));
    IntPtr os = Marshal.AllocHGlobal(8); Marshal.WriteIntPtr(os,0,vtbl);
    ms = new MemoryStream();
    hr = OleConvertIStorageToOLESTREAM(s, os);
    r += " conv="+hr.ToString("x")+" ole1="+ms.Length;
    File.WriteAllBytes(outPrefix+".ole1", ms.ToArray());
    GC.KeepAlive(g); GC.KeepAlive(p);
    Marshal.ReleaseComObject(s);
    try{File.Delete(tmp);}catch{}
    return r;
  }
}
'@
if ($Mode -eq 'file') { [P]::Run($Out, $File) }
if ($Mode -eq 'build') {
  $nm = [string][char]1 + "Ole10Native"
  $bmp = [IO.File]::ReadAllBytes("$Dir\Format24bppRgb-7.bmp")
  [P]::Build("$Dir\pbrush", "{0003000A-0000-0000-C000-000000000046}", "Bitmap Image", $nm, $bmp, "")
  $zip = [byte[]](0x50,0x4b,3,4) + [byte[]](1..200)
  [P]::Build("$Dir\word12", "{F4754C9B-64F5-4B40-8AF4-679732AC0607}", "Microsoft Word Document", "Package", $zip, "")
  [P]::Build("$Dir\excel8", "{00020820-0000-0000-C000-000000000046}", "Microsoft Excel Worksheet", "Workbook", $zip, "")
}

if ($Mode -eq 'docfile') {
  $r = New-Object System.Random(7)
  foreach ($cfg in @(@(512,10000),@(4096,10000),@(512,12000000),@(4096,12000000),@(512,5000),@(4096,3000))) {
    $big = New-Object byte[] $cfg[1]; $r.NextBytes($big); $small = [Text.Encoding]::ASCII.GetBytes("small stream of " + $cfg[0])
    $p = "$Dir\cf-$($cfg[0])-$($cfg[1]).cf"; Remove-Item $p -ErrorAction SilentlyContinue
    [P]::Docfile($p, [uint32]$cfg[0], $big, $small); [IO.File]::WriteAllBytes("$p.big", $big); [IO.File]::WriteAllBytes("$p.small", $small)
  }
}
