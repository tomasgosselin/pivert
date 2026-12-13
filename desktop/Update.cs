// The per-user MSI replaces the outer launcher. This window runs in a
// separate immutable version folder and can finish the handoff itself.
using System;
using System.IO;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed partial class Desktop
{
    readonly string updates;
    bool updating;
    Installer pending;

    static bool IsInstalled(string root)
    {
        try {
            string launcher = Path.Combine(root, "PiVErt.exe");
            string registered = Registry.GetValue(@"HKEY_CURRENT_USER\Software\PiVErt\Desktop", "Installed", null) as string;
            return File.Exists(launcher) && registered == typeof(Desktop).Assembly.GetName().Version.ToString(3)
                && FileVersionInfo.GetVersionInfo(launcher).ProductVersion == Application.ProductVersion;
        } catch { return false; }
    }

    void ReportUpdate(string stage)
    {
        if (closing || IsDisposed) return;
        pane.CoreWebView2.PostWebMessageAsString("update:" + stage);
    }

    async void PrepareUpdate(string tag, string sha)
    {
        if (updating || closing || !IsInstalled(profile)) { ReportUpdate("changed"); return; }
        updating = true;
        string id = Guid.NewGuid().ToString("N");
        string file = Path.Combine(updates, id + ".msi");
        string failure = "failed";
        try {
            Directory.CreateDirectory(updates);
            pane.Enabled = false;
            ReportUpdate("0");
            // Only our bundled server can answer on this pipe. The page cannot
            // pass in paths, URLs, arguments or the trusted installation digest.
            await server.StandardInput.WriteLineAsync("install " + tag + " " + sha + " " + id);
            await server.StandardInput.FlushAsync();
            while (!closing)
            {
                string line = await server.StandardOutput.ReadLineAsync();
                if (line == null || closing) return;
                if (!line.StartsWith("update:", StringComparison.Ordinal)) continue;
                string status = line.Substring(7);
                int progress;
                if (Int32.TryParse(status, out progress) && progress >= 0 && progress <= 99)
                {
                    ReportUpdate(status);
                    continue;
                }
                if (status != "ready:" + sha) { failure = status; return; }
                ReportUpdate("installing");
                pending = new Installer(file, sha, tag.TrimStart('v'), profile);
                // Leave the normal unsaved project/Compose prompt in place.
                Close();
                if (!closing) failure = "cancelled";
                return;
            }
        }
        catch (InvalidDataException) { failure = "integrity"; }
        catch { failure = "failed"; }
        finally
        {
            if (!closing) {
                if (pending != null) pending.Dispose();
                pending = null;
                try { File.Delete(file); } catch {}
                updating = false;
                pane.Enabled = true;
                ReportUpdate(failure);
            }
        }
    }

    sealed class Installer : IDisposable
    {
        readonly string file, target, version;
        readonly FileStream verified;
        public Installer(string path, string digest, string next, string root)
        {
            file = path;
            target = Path.Combine(root, "PiVErt.exe");
            version = next;
            // Keep the validated file open without write or delete sharing
            // through the MSI transaction.
            verified = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read);
            try {
                using (var hash = SHA256.Create())
                {
                    string actual = BitConverter.ToString(hash.ComputeHash(verified)).Replace("-", "");
                    if (!String.Equals(actual, digest, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException();
                }
            } catch { verified.Dispose(); throw; }
        }

        public void Dispose()
        {
            verified.Dispose();
            try { File.Delete(file); } catch {}
        }

        public string Install()
        {
            string reason = "";
            try {
                var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "msiexec.exe"),
                    "/i \"" + file + "\" /passive /norestart");
                info.UseShellExecute = false;
                info.WorkingDirectory = Environment.SystemDirectory;
                using (var process = Process.Start(info)) {
                    process.WaitForExit();
                    int code = process.ExitCode;
                    if (code == 3010) {
                        MessageBox.Show("Windows demande un redémarrage pour terminer la mise à jour de PiVErt.", "PiVErt");
                        return null;
                    }
                    if (code != 0) reason = "Windows Installer · " + code;
                    else if (!File.Exists(target) || FileVersionInfo.GetVersionInfo(target).ProductVersion != version)
                        reason = "Version " + version + " non confirmée.";
                    else return target;
                }
            }
            catch { reason = "Windows Installer indisponible."; }
            finally { Dispose(); }
            bool available = File.Exists(target);
            MessageBox.Show("Mise à jour interrompue. " + reason + (available ?
                "\nPiVErt va rouvrir la version installée." : "\nRelance l’installation depuis le MSI."),
                "PiVErt", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return available ? target : null;
        }
    }

    static void Restart(string launcher)
    {
        try {
            var start = new ProcessStartInfo(launcher);
            start.UseShellExecute = false;
            start.WorkingDirectory = Path.GetDirectoryName(launcher);
            using (Process.Start(start)) {}
        }
        catch { MessageBox.Show("Ouvre PiVErt depuis le menu Démarrer.", "PiVErt"); }
    }
}
