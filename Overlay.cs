using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class AssistantPill : Form
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessage(IntPtr window, int command, IntPtr argument, string text);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    public static void SetCue(TextBox input, string text)
    {
        SendMessage(input.Handle, 0x1501, new IntPtr(1), text);
    }

    public AssistantPill()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(23, 31, 39);
        ForeColor = Color.FromArgb(242, 246, 247);
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        int diameter = Math.Min(Width, Height);
        if (diameter <= 0) return;
        using (var path = new GraphicsPath())
        {
            path.AddArc(0, 0, diameter, diameter, 180, 90);
            path.AddArc(Width - diameter, 0, diameter, diameter, 270, 90);
            path.AddArc(Width - diameter, Height - diameter, diameter, diameter, 0, 90);
            path.AddArc(0, Height - diameter, diameter, diameter, 90, 90);
            path.CloseFigure();
            var previous = Region;
            Region = new Region(path);
            if (previous != null) previous.Dispose();
        }
    }
}

public sealed class VoiceFlower : Button
{
    public VoiceFlower()
    {
        AccessibleName = "Record or transcribe";
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
    }

    public void SetRecording(bool active)
    {
        ForeColor = active ? Color.FromArgb(255, 177, 146) : Color.FromArgb(156, 226, 201);
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float x = Width / 2f;
        float y = Height / 2f;
        using (var brush = new SolidBrush(ForeColor))
        {
            for (int i = 0; i < 6; i++)
            {
                double angle = i * Math.PI / 3 - Math.PI / 2;
                float dx = (float)Math.Cos(angle) * 8;
                float dy = (float)Math.Sin(angle) * 8;
                g.FillEllipse(brush, x + dx - 3, y + dy - 3, 6, 6);
            }
            g.FillEllipse(brush, x - 2, y - 2, 4, 4);
        }
    }
}

public sealed class DesktopCallout : AssistantPill
{
    private readonly Label message;
    private readonly Timer expiry = new Timer { Interval = 8000 };

    public DesktopCallout()
    {
        Text = "PetalDesk callout";
        ClientSize = new Size(294, 56);
        message = new Label {
            Name = "CalloutMessage", AccessibleName = "PetalDesk response",
            ForeColor = ForeColor, BackColor = BackColor, Bounds = new Rectangle(14, 5, 234, 46),
            TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true
        };
        var dismiss = new Button {
            Name = "DismissCallout", AccessibleName = "Dismiss callout", Text = "×",
            Bounds = new Rectangle(253, 10, 31, 35), ForeColor = ForeColor, FlatStyle = FlatStyle.Flat
        };
        dismiss.FlatAppearance.BorderSize = 0;
        dismiss.Click += (sender, args) => Hide();
        expiry.Tick += (sender, args) => { expiry.Stop(); Hide(); };
        Controls.Add(message);
        Controls.Add(dismiss);
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get {
            var p = base.CreateParams;
            p.ExStyle |= 0x08000080;  // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            return p;
        }
    }

    public bool Present(string text, Rectangle subject, Rectangle composer)
    {
        var area = Screen.FromRectangle(subject).WorkingArea;
        const int gap = 10;
        int y = Math.Max(area.Top + gap, Math.Min(subject.Top, area.Bottom - Height - gap));
        int x = Math.Max(area.Left + gap, Math.Min(subject.Left, area.Right - Width - gap));
        var candidates = new[] {
            new Rectangle(subject.Right + gap, y, Width, Height),
            new Rectangle(subject.Left - Width - gap, y, Width, Height),
            new Rectangle(x, subject.Top - Height - gap, Width, Height),
            new Rectangle(x, subject.Bottom + gap, Width, Height)
        };
        foreach (var candidate in candidates)
        {
            if (!area.Contains(candidate) || candidate.IntersectsWith(subject) || candidate.IntersectsWith(composer)) continue;
            Location = candidate.Location;
            message.Text = text;
            Show();
            expiry.Stop();
            expiry.Start();
            return true;
        }
        Hide();
        return false;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) expiry.Dispose();
        base.Dispose(disposing);
    }
}

public sealed class VoiceCapture : IDisposable
{
    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    private struct WaveFormat
    {
        public ushort Tag, Channels;
        public uint SampleRate, AverageBytes;
        public ushort BlockAlign, Bits, Extra;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WaveHeader
    {
        public IntPtr Data;
        public uint Length, Recorded;
        public IntPtr User;
        public uint Flags, Loops;
        public IntPtr Next, Reserved;
    }

    [DllImport("winmm.dll")] private static extern int waveInOpen(out IntPtr input, uint device, ref WaveFormat format, IntPtr callback, IntPtr context, uint flags);
    [DllImport("winmm.dll")] private static extern int waveInPrepareHeader(IntPtr input, IntPtr header, int size);
    [DllImport("winmm.dll")] private static extern int waveInAddBuffer(IntPtr input, IntPtr header, int size);
    [DllImport("winmm.dll")] private static extern int waveInStart(IntPtr input);
    [DllImport("winmm.dll")] private static extern int waveInReset(IntPtr input);
    [DllImport("winmm.dll")] private static extern int waveInUnprepareHeader(IntPtr input, IntPtr header, int size);
    [DllImport("winmm.dll")] private static extern int waveInClose(IntPtr input);

    private static readonly int HeaderSize = Marshal.SizeOf(typeof(WaveHeader));
    private IntPtr input, header, buffer;
    private bool prepared;

    private static void Check(int result)
    {
        if (result != 0) throw new InvalidOperationException("The default microphone could not be used (" + result + ").");
    }

    public void Start()
    {
        var format = new WaveFormat { Tag = 1, Channels = 1, SampleRate = 16000, AverageBytes = 32000, BlockAlign = 2, Bits = 16 };
        try
        {
            Check(waveInOpen(out input, uint.MaxValue, ref format, IntPtr.Zero, IntPtr.Zero, 0));
            buffer = Marshal.AllocHGlobal(30 * 32000);
            header = Marshal.AllocHGlobal(HeaderSize);
            Marshal.StructureToPtr(new WaveHeader { Data = buffer, Length = 30 * 32000 }, header, false);
            Check(waveInPrepareHeader(input, header, HeaderSize));
            prepared = true;
            Check(waveInAddBuffer(input, header, HeaderSize));
            Check(waveInStart(input));
        }
        catch { Dispose(); throw; }
    }

    public byte[] Finish()
    {
        try
        {
            Check(waveInReset(input));
            var captured = (WaveHeader)Marshal.PtrToStructure(header, typeof(WaveHeader));
            var samples = new byte[captured.Recorded];
            Marshal.Copy(buffer, samples, 0, samples.Length);
            using (var stream = new MemoryStream())
            using (var writer = new BinaryWriter(stream))
            {
                writer.Write(0x46464952); writer.Write(samples.Length + 36); writer.Write(0x45564157);
                writer.Write(0x20746D66); writer.Write(16);
                writer.Write((short)1); writer.Write((short)1); writer.Write(16000); writer.Write(32000);
                writer.Write((short)2); writer.Write((short)16);
                writer.Write(0x61746164); writer.Write(samples.Length); writer.Write(samples);
                return stream.ToArray();
            }
        }
        finally { Dispose(); }
    }

    public void Dispose()
    {
        if (input != IntPtr.Zero)
        {
            waveInReset(input);
            if (prepared) waveInUnprepareHeader(input, header, HeaderSize);
            waveInClose(input);
        }
        if (header != IntPtr.Zero) Marshal.FreeHGlobal(header);
        if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
        input = header = buffer = IntPtr.Zero;
        prepared = false;
    }
}
