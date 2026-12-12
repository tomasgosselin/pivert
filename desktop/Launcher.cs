// Single-file distribution. Unpack each build atomically, away from user data.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

internal static class Launcher
{
    [STAThread]
    static int Main(string[] args)
    {
        bool test = args.Length == 1 && args[0] == "--smoke";
        try
        {
            string root = test ? Path.Combine(Path.GetTempPath(), "PiVErt-" + Guid.NewGuid().ToString("N"))
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PiVErt");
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
            var launch = new ProcessStartInfo(Path.Combine(app, "PiVErt.exe"), test ? "--smoke" : "");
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
