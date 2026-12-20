# Closes the room-screen windows OBS opened (its fullscreen and windowed projectors).
# Windows only. Sends a normal "close" to each OBS window whose title contains "Projector";
# the OBS main window and every other program are left alone. Prints: closed=<number>
# Run by Cue Card when End show runs (if turned on on the Devices page), or by hand.
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class CueCardWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<KeyValuePair<IntPtr, uint>> Windows() {
    var list = new List<KeyValuePair<IntPtr, uint>>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) { uint pid; GetWindowThreadProcessId(h, out pid); list.Add(new KeyValuePair<IntPtr, uint>(h, pid)); } return true; }, IntPtr.Zero);
    return list;
  }
  public static string Title(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}
"@
$obs = @{}
Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^obs(64|32)?$' } | ForEach-Object { $obs[[uint32]$_.Id] = $true }
$closed = 0
foreach ($w in [CueCardWin]::Windows()) {
  if (-not $obs.ContainsKey([uint32]$w.Value)) { continue }
  $t = [CueCardWin]::Title($w.Key)
  if ($t -match 'Projector' -and $t -notmatch '^OBS ') { [CueCardWin]::Close($w.Key); $closed++ }
}
Write-Output "closed=$closed"
