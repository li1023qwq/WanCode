Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class VJ {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
[VJ]::SetProcessDPIAware() | Out-Null
$h = [IntPtr](Get-Process app | Where-Object {$_.MainWindowHandle -ne 0} | Select-Object -First 1).MainWindowHandle
$r = New-Object VJ+RECT
[VJ]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right-$r.Left; $h2 = $r.Bottom-$r.Top
$bmp = New-Object System.Drawing.Bitmap $w,$h2
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left,$r.Top,0,0,(New-Object System.Drawing.Size $w,$h2))
$bmp.Save("D:/WanYe/WanCode/scripts/window.png")
Write-Output "$w x $h2"
