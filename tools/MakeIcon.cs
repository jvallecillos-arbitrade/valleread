// Genera assets\icon.ico (varios tamaños, PNG dentro de ICO) y assets\icon.png
// Compilar con el csc de .NET Framework: csc tools\MakeIcon.cs /r:System.Drawing.dll
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

static class MakeIcon
{
    static GraphicsPath Round(RectangleF r, float rad)
    {
        var p = new GraphicsPath(); float d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure(); return p;
    }

    static Bitmap Draw(int s)
    {
        var bmp = new Bitmap(s, s, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            float m = s * 0.04f;
            var r = new RectangleF(m, m, s - 2 * m, s - 2 * m);
            using (var path = Round(r, s * 0.2f))
            using (var br = new LinearGradientBrush(r, Color.FromArgb(58, 160, 255), Color.FromArgb(10, 72, 170), 60f))
                g.FillPath(br, path);
            // libro abierto
            float cx = s / 2f, top = s * 0.27f, bottom = s * 0.75f, w = s * 0.31f;
            using (var page = new SolidBrush(Color.White))
            using (var pageR = new SolidBrush(Color.FromArgb(232, 240, 252)))
            {
                var left = new GraphicsPath();
                left.AddBezier(cx, top + s * 0.04f, cx - w * 0.45f, top - s * 0.02f, cx - w * 0.8f, top - s * 0.01f, cx - w, top + s * 0.02f);
                left.AddLine(cx - w, top + s * 0.02f, cx - w, bottom - s * 0.02f);
                left.AddBezier(cx - w, bottom - s * 0.02f, cx - w * 0.8f, bottom - s * 0.05f, cx - w * 0.45f, bottom - s * 0.06f, cx, bottom);
                left.CloseFigure();
                g.FillPath(page, left);
                var right = new GraphicsPath();
                right.AddBezier(cx, top + s * 0.04f, cx + w * 0.45f, top - s * 0.02f, cx + w * 0.8f, top - s * 0.01f, cx + w, top + s * 0.02f);
                right.AddLine(cx + w, top + s * 0.02f, cx + w, bottom - s * 0.02f);
                right.AddBezier(cx + w, bottom - s * 0.02f, cx + w * 0.8f, bottom - s * 0.05f, cx + w * 0.45f, bottom - s * 0.06f, cx, bottom);
                right.CloseFigure();
                g.FillPath(pageR, right);
            }
            if (s >= 32)
                using (var pen = new Pen(Color.FromArgb(120, 10, 72, 170), Math.Max(1f, s * 0.022f)))
                {
                    pen.StartCap = pen.EndCap = LineCap.Round;
                    for (int i = 0; i < 3; i++)
                    {
                        float y = top + s * (0.12f + i * 0.09f);
                        g.DrawLine(pen, cx - w * 0.75f, y, cx - w * 0.18f, y + s * 0.01f);
                        g.DrawLine(pen, cx + w * 0.18f, y + s * 0.01f, cx + w * 0.75f, y);
                    }
                }
        }
        return bmp;
    }

    static void Main(string[] args)
    {
        string dir = args.Length > 0 ? args[0] : "assets";
        Directory.CreateDirectory(dir);
        int[] sizes = { 16, 24, 32, 48, 64, 128, 256 };
        var pngs = new List<byte[]>();
        foreach (int s in sizes)
            using (var b = Draw(s)) using (var ms = new MemoryStream()) { b.Save(ms, ImageFormat.Png); pngs.Add(ms.ToArray()); }
        using (var b = Draw(512)) b.Save(Path.Combine(dir, "icon.png"), ImageFormat.Png);
        using (var fs = new FileStream(Path.Combine(dir, "icon.ico"), FileMode.Create))
        using (var w = new BinaryWriter(fs))
        {
            w.Write((short)0); w.Write((short)1); w.Write((short)sizes.Length);
            int offset = 6 + 16 * sizes.Length;
            for (int i = 0; i < sizes.Length; i++)
            {
                w.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i])); w.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i]));
                w.Write((byte)0); w.Write((byte)0); w.Write((short)1); w.Write((short)32);
                w.Write(pngs[i].Length); w.Write(offset); offset += pngs[i].Length;
            }
            foreach (var p in pngs) w.Write(p);
        }
        Console.WriteLine("Icono creado en " + dir);
    }
}
