// Single-file distribution. Unpack each build atomically, away from user data.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Text.RegularExpressions;

internal static class Launcher
{
    // Older builds don't have an updater. The interactive MSI's Finish option
    // requests a normal close only from our previous installed desktop window.
    static bool CloseEarlierDesktop(string root)
    {
        var current = Assembly.GetExecutingAssembly().GetName().Version;
        var prefix = Path.Combine(root, "versions") + Path.DirectorySeparatorChar;
        using (var self = Process.GetCurrentProcess())
        foreach (Process other in Process.GetProcessesByName("PiVErt"))
        using (other)
        {
            try
            {
                if (other.Id == self.Id || other.SessionId != self.SessionId || other.MainWindowHandle == IntPtr.Zero) continue;
                string path = other.MainModule.FileName;
                if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
                    !Regex.IsMatch(path.Substring(prefix.Length), @"^[0-9A-F]{24}\\PiVErt\\PiVErt\.exe$")) continue;
                var previous = FileVersionInfo.GetVersionInfo(path);
                if (previous.ProductName != "PiVErt Desktop" ||
                    new Version(previous.FileMajorPart, previous.FileMinorPart, previous.FileBuildPart, 0) >= current) continue;
                if (!other.CloseMainWindow() || !other.WaitForExit(60000)) return false;
            }
            catch (InvalidOperationException) { /* Already closed. */ }
            catch (System.ComponentModel.Win32Exception) { /* Different user. */ }
        }
        return true;
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool test = args.Length == 1 && args[0] == "--smoke";
        try
        {
            string root = test ? Path.Combine(Path.GetTempPath(), "PiVErt-" + Guid.NewGuid().ToString("N"))
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PiVErt");
            bool installed = !test && String.Equals(Application.ExecutablePath, Path.Combine(root, "PiVErt.exe"), StringComparison.OrdinalIgnoreCase);
            if (installed && args.Length == 1 && args[0] == "--from-msi" && !CloseEarlierDesktop(root))
            {
                MessageBox.Show("PiVErt est installé. L’ancienne fenêtre est restée ouverte. Enregistre ton travail avant de relancer PiVErt.", "PiVErt");
                return 0;
            }
            string version;
            using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("windows.zip"))
            using (var hash = SHA256.Create())
            {
                string id = BitConverter.ToString(hash.ComputeHash(payload)).Replace("-", "").Substring(0, 24);
                version = Path.Combine(root, "versions", id);
                if (!Directory.Exists(version))
                {
                    payload.Position = 0;
                    string stage = version + "-" + Guid.NewGuid().ToString("N");
                    Directory.CreateDirectory(stage);
                    using (var zip = new ZipArchive(payload, ZipArchiveMode.Read))
                        zip.ExtractToDirectory(stage);
                    try { Directory.Move(stage, version); }
                    catch (IOException) { if (!Directory.Exists(version)) throw; }
                }
            }
            string app = Path.Combine(version, "PiVErt");
            var launch = new ProcessStartInfo(Path.Combine(app, "PiVErt.exe"), test ? "--smoke" : installed ? "--installed" : "");
            launch.WorkingDirectory = app;
            launch.UseShellExecute = false;
            using (var window = Process.Start(launch))
            {
                if (!test) return 0;
                window.WaitForExit();
                return window.ExitCode;
            }
        }
        catch (Exception ex)
        {
            if (!test) MessageBox.Show("Impossible de décompresser ou démarrer PiVErt. Vérifie l’espace disponible et les droits locaux.\n" + ex.GetType().Name,
                "PiVErt", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 10;
        }
    }
}
