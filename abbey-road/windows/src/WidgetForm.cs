using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Allegro
{
    internal sealed class WinWidgetConfig
    {
        public bool enabled = true;
        public string kind = "focus";       // focus | today | next
        public string size = "medium";      // small | medium | large
        public int opacity = 92;            // 60..100
        public bool locked = false;
        public bool clickThrough = false;
        public bool autoShow = true;
        public int x = -1;
        public int y = -1;
    }

    /// <summary>
    /// Windows 桌面贴片窗体（方案 A）：
    /// 无边框、不抢焦点（WS_EX_NOACTIVATE）、置底常驻桌面（HWND_BOTTOM），
    /// 支持自由拖拽/锁定位置、小中大三尺寸、透明度调节以及 Win32 鼠标穿透（WS_EX_TRANSPARENT）。
    /// </summary>
    public sealed class WidgetForm : Form
    {
        private const int WS_EX_TRANSPARENT = 0x00000020;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int GWL_EXSTYLE = -20;
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;
        private const int DRAG_BAR_H = 24;

        private static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOACTIVATE = 0x0010;

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
        private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
        private static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);

        [DllImport("user32.dll")]
        private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);

        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        private readonly Action _onOpenMain;
        private readonly Action _onConfigChanged;

        private WinWidgetConfig _cfg = new WinWidgetConfig();
        private Dictionary<string, object> _payload = new Dictionary<string, object>();
        private long _updatedAtMs = 0;
        private bool _forceDark = false;
        private bool _dragging = false;
        private Point _dragStartMouse;
        private Point _dragStartLoc;
        private Timer _refreshTimer;

        public WidgetForm(Action onOpenMain, Action onConfigChanged)
        {
            _onOpenMain = onOpenMain;
            _onConfigChanged = onConfigChanged;

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            DoubleBuffered = true;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
            Font = new Font("Microsoft YaHei UI", 12.5f, FontStyle.Regular, GraphicsUnit.Pixel);

            LoadConfigFromDisk();
            LoadPayloadFromDisk();
            ApplyConfigToWindow(false);

            _refreshTimer = new Timer();
            _refreshTimer.Interval = 60000;
            _refreshTimer.Tick += delegate { Invalidate(); };
            _refreshTimer.Start();
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                if (_cfg != null && _cfg.clickThrough)
                {
                    cp.ExStyle |= WS_EX_TRANSPARENT;
                }
                return cp;
            }
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE)
            {
                m.Result = (IntPtr)MA_NOACTIVATE;
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            SendToDesktopBottom();
        }

        private void SendToDesktopBottom()
        {
            try
            {
                if (IsHandleCreated)
                {
                    SetWindowPos(Handle, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                }
            }
            catch (Exception) { }
        }

        internal WinWidgetConfig CurrentConfig()
        {
            return _cfg;
        }

        internal string GetConfigJson()
        {
            return _json.Serialize(_cfg);
        }

        internal string GetDiagnosticsJson()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["platform"] = "windows";
            d["visible"] = Visible && _cfg.enabled;
            d["clickThrough"] = _cfg.clickThrough;
            d["locked"] = _cfg.locked;
            d["updatedAt"] = _updatedAtMs;
            d["hasPayload"] = _payload.Count > 0;
            d["dateText"] = Str(_payload, "dateText");
            return _json.Serialize(d);
        }

        public void SetDarkTheme(bool dark)
        {
            _forceDark = dark;
            Invalidate();
        }

        public void UpdatePayload(string rawJson)
        {
            if (string.IsNullOrEmpty(rawJson)) { return; }
            try
            {
                Dictionary<string, object> obj = _json.Deserialize<Dictionary<string, object>>(rawJson);
                if (obj != null)
                {
                    _payload = obj;
                    _updatedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    SavePayloadToDisk(rawJson);
                    if (_payload.ContainsKey("theme"))
                    {
                        string th = Str(_payload, "theme");
                        if (th == "dark") { _forceDark = true; }
                        else if (th == "light") { _forceDark = false; }
                    }
                    Invalidate();
                }
            }
            catch (Exception) { }
        }

        public void UpdateConfigJson(string rawJson)
        {
            if (string.IsNullOrEmpty(rawJson)) { return; }
            try
            {
                Dictionary<string, object> map = _json.Deserialize<Dictionary<string, object>>(rawJson);
                if (map == null) { return; }
                if (map.ContainsKey("enabled")) { _cfg.enabled = Bool(map["enabled"], _cfg.enabled); }
                if (map.ContainsKey("kind")) { _cfg.kind = NormKind(Str(map, "kind")); }
                if (map.ContainsKey("size")) { _cfg.size = NormSize(Str(map, "size")); }
                if (map.ContainsKey("opacity")) { _cfg.opacity = ClampInt(Int(map["opacity"], _cfg.opacity), 55, 100); }
                if (map.ContainsKey("locked")) { _cfg.locked = Bool(map["locked"], _cfg.locked); }
                if (map.ContainsKey("clickThrough")) { _cfg.clickThrough = Bool(map["clickThrough"], _cfg.clickThrough); }
                if (map.ContainsKey("autoShow")) { _cfg.autoShow = Bool(map["autoShow"], _cfg.autoShow); }
                SaveConfigToDisk();
                ApplyConfigToWindow(true);
                if (_onConfigChanged != null) { _onConfigChanged(); }
            }
            catch (Exception) { }
        }

        public void ToggleEnabled()
        {
            _cfg.enabled = !_cfg.enabled;
            SaveConfigToDisk();
            ApplyConfigToWindow(true);
            if (_onConfigChanged != null) { _onConfigChanged(); }
        }

        public void CycleKind()
        {
            string[] order = new string[] { "focus", "today", "next" };
            int idx = Array.IndexOf(order, _cfg.kind);
            _cfg.kind = order[(idx + 1) % order.Length];
            SaveConfigToDisk();
            ApplyConfigToWindow(true);
            if (_onConfigChanged != null) { _onConfigChanged(); }
        }

        public void ToggleLocked()
        {
            _cfg.locked = !_cfg.locked;
            SaveConfigToDisk();
            ApplyConfigToWindow(true);
            if (_onConfigChanged != null) { _onConfigChanged(); }
        }

        public void ToggleClickThrough()
        {
            _cfg.clickThrough = !_cfg.clickThrough;
            SaveConfigToDisk();
            ApplyConfigToWindow(true);
            if (_onConfigChanged != null) { _onConfigChanged(); }
        }

        private void ApplyConfigToWindow(bool syncVisibility)
        {
            float dpiScale = 1f;
            try
            {
                using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) { dpiScale = g.DpiX / 96f; }
            }
            catch (Exception) { dpiScale = 1f; }

            int baseW = 372, baseH = 192;
            if (_cfg.size == "small") { baseW = 205; baseH = 200; }
            else if (_cfg.size == "large") { baseW = 372; baseH = 386; }
            int dragExtra = _cfg.locked ? 0 : DRAG_BAR_H;

            Size targetSize = new Size(
                (int)Math.Round(baseW * dpiScale),
                (int)Math.Round((baseH + dragExtra) * dpiScale)
            );
            Size = targetSize;

            Rectangle wa = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1280, 720);
            if (_cfg.x < 0 || _cfg.y < 0)
            {
                _cfg.x = Math.Max(wa.Left + 16, wa.Right - Width - 28);
                _cfg.y = Math.Max(wa.Top + 16, wa.Top + 28);
            }
            int cx = Math.Max(wa.Left, Math.Min(_cfg.x, wa.Right - Math.Min(Width, 120)));
            int cy = Math.Max(wa.Top, Math.Min(_cfg.y, wa.Bottom - Math.Min(Height, 100)));
            Location = new Point(cx, cy);

            Opacity = ClampInt(_cfg.opacity, 55, 100) / 100.0;
            ApplyRoundRegion((int)Math.Round(20 * dpiScale));
            ApplyClickThroughStyle(_cfg.clickThrough);

            if (syncVisibility)
            {
                if (_cfg.enabled && !Visible) { Show(); SendToDesktopBottom(); }
                else if (!_cfg.enabled && Visible) { Hide(); }
            }
            Invalidate();
        }

        private void ApplyRoundRegion(int radius)
        {
            try
            {
                if (!IsHandleCreated) { return; }
                IntPtr rgn = CreateRoundRectRgn(0, 0, Width + 1, Height + 1, radius, radius);
                if (rgn != IntPtr.Zero)
                {
                    SetWindowRgn(Handle, rgn, true);
                }
            }
            catch (Exception) { }
        }

        private void ApplyClickThroughStyle(bool enable)
        {
            try
            {
                if (!IsHandleCreated) { return; }
                if (IntPtr.Size == 8)
                {
                    long ex = GetWindowLongPtr64(Handle, GWL_EXSTYLE).ToInt64();
                    ex |= (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
                    if (enable) { ex |= WS_EX_TRANSPARENT; } else { ex &= ~((long)WS_EX_TRANSPARENT); }
                    SetWindowLongPtr64(Handle, GWL_EXSTYLE, new IntPtr(ex));
                }
                else
                {
                    int ex = GetWindowLong32(Handle, GWL_EXSTYLE);
                    ex |= (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
                    if (enable) { ex |= WS_EX_TRANSPARENT; } else { ex &= ~WS_EX_TRANSPARENT; }
                    SetWindowLong32(Handle, GWL_EXSTYLE, ex);
                }
            }
            catch (Exception) { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            float sc = DeviceDpi / 96f;
            ApplyRoundRegion((int)Math.Round(20 * sc));
            ApplyClickThroughStyle(_cfg.clickThrough);
            SendToDesktopBottom();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (_cfg.clickThrough) { return; }
            if (e.Button == MouseButtons.Left && !_cfg.locked && e.Y <= (int)(DRAG_BAR_H * (DeviceDpi / 96f)))
            {
                _dragging = true;
                _dragStartMouse = Cursor.Position;
                _dragStartLoc = Location;
                Capture = true;
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (_dragging)
            {
                Point cur = Cursor.Position;
                Location = new Point(_dragStartLoc.X + cur.X - _dragStartMouse.X, _dragStartLoc.Y + cur.Y - _dragStartMouse.Y);
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (_dragging)
            {
                _dragging = false;
                Capture = false;
                _cfg.x = Location.X;
                _cfg.y = Location.Y;
                SaveConfigToDisk();
                SendToDesktopBottom();
                return;
            }
            if (!_cfg.clickThrough && e.Button == MouseButtons.Left && _onOpenMain != null)
            {
                _onOpenMain();
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            float sc = DeviceDpi / 96f;
            bool dark = _forceDark;
            Color bg = dark ? Color.FromArgb(24, 29, 40) : Color.FromArgb(251, 252, 255);
            Color surface = dark ? Color.FromArgb(35, 42, 57) : Color.FromArgb(240, 244, 251);
            Color stroke = dark ? Color.FromArgb(46, 255, 255, 255) : Color.FromArgb(28, 17, 24, 39);
            Color cTitle = dark ? Color.FromArgb(243, 246, 252) : Color.FromArgb(20, 26, 38);
            Color cText = dark ? Color.FromArgb(196, 206, 224) : Color.FromArgb(72, 84, 106);
            Color cDim = dark ? Color.FromArgb(136, 149, 173) : Color.FromArgb(124, 136, 158);
            Color accent = ParseColor(Str(_payload, "accent"), Color.FromArgb(124, 110, 230));
            Color accentSoft = Color.FromArgb(dark ? 44 : 28, accent.R, accent.G, accent.B);

            g.Clear(bg);
            using (Pen borderPen = new Pen(stroke, 1.2f))
            using (GraphicsPath outerPath = RoundedPath(new RectangleF(0.6f, 0.6f, Width - 1.4f, Height - 1.4f), 20 * sc))
            {
                g.DrawPath(borderPen, outerPath);
            }

            float topOffset = 0f;
            if (!_cfg.locked)
            {
                float barH = DRAG_BAR_H * sc;
                using (SolidBrush barBr = new SolidBrush(surface))
                {
                    g.FillRectangle(barBr, 0, 0, Width, barH);
                }
                using (Font fBar = PxFont(11f * sc, FontStyle.Regular))
                using (SolidBrush dimBr = new SolidBrush(cDim))
                using (StringFormat sf = SingleLineFmt())
                {
                    float fH = fBar.GetHeight(g);
                    RectangleF barRect = new RectangleF(12 * sc, Math.Max(0f, (barH - fH) / 2f), Math.Max(40f, Width - 24 * sc), fH + 2 * sc);
                    g.DrawString("⋮⋮ 拖动贴片 · 托盘菜单可锁定或穿透", fBar, dimBr, barRect, sf);
                }
                topOffset = barH;
            }

            float pad = 14 * sc;
            RectangleF area = new RectangleF(pad, topOffset + pad, Width - pad * 2, Height - topOffset - pad * 2);

            if (_cfg.kind == "next")
            {
                PaintNext(g, area, sc, accent, accentSoft, cTitle, cText, cDim);
            }
            else if (_cfg.kind == "today")
            {
                PaintToday(g, area, sc, accent, accentSoft, cTitle, cText, cDim);
            }
            else
            {
                PaintFocus(g, area, sc, accent, accentSoft, surface, cTitle, cText, cDim);
            }
        }

        private Font PxFont(float px, FontStyle style)
        {
            return new Font(Font.FontFamily, Math.Max(9f, px), style, GraphicsUnit.Pixel);
        }

        private static StringFormat SingleLineFmt()
        {
            StringFormat sf = (StringFormat)StringFormat.GenericTypographic.Clone();
            sf.FormatFlags |= StringFormatFlags.NoWrap;
            sf.Trimming = StringTrimming.EllipsisCharacter;
            return sf;
        }

        private static StringFormat MultiLineFmt()
        {
            StringFormat sf = (StringFormat)StringFormat.GenericTypographic.Clone();
            sf.Trimming = StringTrimming.EllipsisWord;
            return sf;
        }

        private void PaintNext(Graphics g, RectangleF area, float sc, Color accent, Color accentSoft, Color cTitle, Color cText, Color cDim)
        {
            string lbl = Str(_payload, "nextLabel", "下一节课");
            string inTxt = Str(_payload, "nextIn");
            string name = Str(_payload, "nextName");
            string place = Str(_payload, "nextPlace");
            string time = Str(_payload, "nextTime");
            bool has = !string.IsNullOrEmpty(name);

            using (Font fDim = PxFont(12f * sc, FontStyle.Regular))
            using (Font fPill = PxFont(11.5f * sc, FontStyle.Bold))
            using (Font fName = PxFont(17f * sc, FontStyle.Bold))
            using (Font fPlace = PxFont(14.5f * sc, FontStyle.Bold))
            using (Font fTime = PxFont(12.5f * sc, FontStyle.Regular))
            using (SolidBrush brTitle = new SolidBrush(cTitle))
            using (SolidBrush brText = new SolidBrush(cText))
            using (SolidBrush brDim = new SolidBrush(cDim))
            using (SolidBrush brAccent = new SolidBrush(accent))
            using (StringFormat sfOne = SingleLineFmt())
            using (StringFormat sfWrap = MultiLineFmt())
            {
                float pillW = 0f;
                if (!string.IsNullOrEmpty(inTxt))
                {
                    pillW = DrawPill(g, inTxt, fPill, accent, accentSoft, area.Right, area.Top - 1 * sc, sc, true);
                }
                float headW = pillW > 0f ? Math.Max(40f, area.Width - pillW - 8 * sc) : area.Width;
                g.DrawString(lbl, fDim, brDim, new RectangleF(area.Left, area.Top, headW, fDim.GetHeight(g) + 2 * sc), sfOne);

                float bottomH = fTime.GetHeight(g) + 4 * sc;
                float midTop = area.Top + fDim.GetHeight(g) + 12 * sc;
                float placeH = (has && !string.IsNullOrEmpty(place)) ? (fPlace.GetHeight(g) + 4 * sc) : 0f;
                float availNameH = Math.Max(fName.GetHeight(g), area.Bottom - bottomH - placeH - midTop - 6 * sc);
                float maxTwoLines = fName.GetHeight(g) * 2.15f;
                string displayName = has ? name : "最近没有安排";
                SizeF measured = g.MeasureString(displayName, fName, (int)Math.Ceiling(area.Width), sfWrap);
                float nameH = Math.Min(Math.Min(maxTwoLines, availNameH), Math.Max(fName.GetHeight(g), measured.Height + 2 * sc));

                g.DrawString(displayName, fName, brTitle, new RectangleF(area.Left, midTop, area.Width, nameH), sfWrap);
                if (has && !string.IsNullOrEmpty(place))
                {
                    float placeY = midTop + nameH + 6 * sc;
                    g.DrawString(place, fPlace, brAccent, new RectangleF(area.Left, placeY, area.Width, placeH), sfOne);
                }
                g.DrawString(has ? time : "打开 Allegro 导入课表", fTime, brText, new RectangleF(area.Left, area.Bottom - fTime.GetHeight(g), area.Width, fTime.GetHeight(g) + 2 * sc), sfOne);
            }
        }

        private void PaintToday(Graphics g, RectangleF area, float sc, Color accent, Color accentSoft, Color cTitle, Color cText, Color cDim)
        {
            string dateTxt = Str(_payload, "dateText", "今天");
            List<Dictionary<string, object>> rows = DictList(_payload, "today");
            int count = rows.Count;
            using (Font fHd = PxFont(14f * sc, FontStyle.Bold))
            using (Font fPill = PxFont(11.5f * sc, FontStyle.Bold))
            using (Font fRow = PxFont(13.5f * sc, FontStyle.Bold))
            using (Font fMeta = PxFont(11.5f * sc, FontStyle.Regular))
            using (SolidBrush brTitle = new SolidBrush(cTitle))
            using (SolidBrush brDim = new SolidBrush(cDim))
            using (StringFormat sfOne = SingleLineFmt())
            {
                float pillW = DrawPill(g, count > 0 ? (count + " 节课") : "无课", fPill, accent, accentSoft, area.Right, area.Top - 1 * sc, sc, true);
                float headW = Math.Max(60f, area.Width - pillW - 8 * sc);
                g.DrawString(dateTxt, fHd, brTitle, new RectangleF(area.Left, area.Top, headW, fHd.GetHeight(g) + 2 * sc), sfOne);

                float y = area.Top + fHd.GetHeight(g) + 12 * sc;
                if (count == 0)
                {
                    g.DrawString("今天没有课，好好休息 ☕", fRow, brDim, new RectangleF(area.Left, y + 18 * sc, area.Width, fRow.GetHeight(g) + 4 * sc), sfOne);
                    return;
                }
                float rowTitleH = fRow.GetHeight(g);
                float rowMetaH = fMeta.GetHeight(g);
                float minRowH = rowTitleH + rowMetaH + 10 * sc;
                int maxRows = _cfg.size == "large" ? 5 : (_cfg.size == "small" ? 2 : 3);
                int showN = Math.Min(count, Math.Min(maxRows, Math.Max(1, (int)Math.Floor((area.Bottom - y + 6 * sc) / minRowH))));
                float rowH = (area.Bottom - y) / Math.Max(1, showN);
                float barH = Math.Max(20 * sc, rowTitleH + rowMetaH - 2 * sc);
                for (int i = 0; i < showN; i++)
                {
                    Dictionary<string, object> r = rows[i];
                    Color col = ParseColor(Str(r, "color"), accent);
                    using (SolidBrush barBr = new SolidBrush(col))
                    {
                        FillRoundedRect(g, barBr, new RectangleF(area.Left, y + 3 * sc, 3.5f * sc, barH), 1.75f * sc);
                    }
                    float tx = area.Left + 11 * sc;
                    float tw = Math.Max(40f, area.Width - 11 * sc);
                    g.DrawString(Str(r, "name"), fRow, brTitle, new RectangleF(tx, y, tw, rowTitleH + 2 * sc), sfOne);
                    string meta = Str(r, "time");
                    string pl = Str(r, "place");
                    if (!string.IsNullOrEmpty(pl)) { meta = string.IsNullOrEmpty(meta) ? pl : (meta + " · " + pl); }
                    g.DrawString(meta, fMeta, brDim, new RectangleF(tx, y + rowTitleH + 2 * sc, tw, rowMetaH + 2 * sc), sfOne);
                    y += rowH;
                }
            }
        }

        private void PaintFocus(Graphics g, RectangleF area, float sc, Color accent, Color accentSoft, Color surface, Color cTitle, Color cText, Color cDim)
        {
            Dictionary<string, object> fc = Dict(_payload, "focus");
            string dateTxt = Str(_payload, "dateText", "今天");
            string summary = Str(fc, "summary", "打开同步");
            List<string> order = StrList(fc, "activeOrder");

            using (Font fHd = PxFont(14f * sc, FontStyle.Bold))
            using (Font fPill = PxFont(11f * sc, FontStyle.Bold))
            using (Font fBoxK = PxFont(11.5f * sc, FontStyle.Bold))
            using (Font fBoxMain = PxFont(13f * sc, FontStyle.Bold))
            using (Font fBoxSub = PxFont(11f * sc, FontStyle.Regular))
            using (SolidBrush brTitle = new SolidBrush(cTitle))
            using (SolidBrush brDim = new SolidBrush(cDim))
            using (StringFormat sfOne = SingleLineFmt())
            {
                string head = _cfg.size == "small" ? "聚焦" : ("聚焦 · " + dateTxt);
                float pillW = DrawPill(g, summary, fPill, accent, accentSoft, area.Right, area.Top - 1 * sc, sc, true);
                float headW = Math.Max(50f, area.Width - pillW - 8 * sc);
                g.DrawString(head, fHd, brTitle, new RectangleF(area.Left, area.Top, headW, fHd.GetHeight(g) + 2 * sc), sfOne);

                float y = area.Top + fHd.GetHeight(g) + 11 * sc;
                if (order.Count == 0)
                {
                    g.DrawString("当前筛选范围暂无待办", fBoxMain, brDim, new RectangleF(area.Left, y + 18 * sc, area.Width, fBoxMain.GetHeight(g) + 4 * sc), sfOne);
                    return;
                }

                if (_cfg.size == "small")
                {
                    PaintFocusBox(g, new RectangleF(area.Left, y, area.Width, area.Bottom - y), order[0], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                    return;
                }

                if (_cfg.size == "large")
                {
                    float topBoxH = Math.Min(122 * sc, (area.Bottom - y - 8 * sc) * 0.44f);
                    PaintFocusBox(g, new RectangleF(area.Left, y, area.Width, topBoxH), order[0], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                    y += topBoxH + 8 * sc;
                    if (order.Count >= 2)
                    {
                        float remH = Math.Max(60 * sc, area.Bottom - y);
                        if (order.Count >= 3)
                        {
                            float colW = (area.Width - 8 * sc) / 2f;
                            PaintFocusBox(g, new RectangleF(area.Left, y, colW, remH), order[1], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                            PaintFocusBox(g, new RectangleF(area.Left + colW + 8 * sc, y, colW, remH), order[2], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                        }
                        else
                        {
                            PaintFocusBox(g, new RectangleF(area.Left, y, area.Width, remH), order[1], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                        }
                    }
                    return;
                }

                float boxH = Math.Max(60 * sc, area.Bottom - y);
                if (order.Count == 1)
                {
                    PaintFocusBox(g, new RectangleF(area.Left, y, area.Width, boxH), order[0], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                }
                else
                {
                    float colW = (area.Width - 8 * sc) / 2f;
                    PaintFocusBox(g, new RectangleF(area.Left, y, colW, boxH), order[0], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                    PaintFocusBox(g, new RectangleF(area.Left + colW + 8 * sc, y, colW, boxH), order[1], fc, sc, accent, surface, cTitle, cDim, fBoxK, fBoxMain, fBoxSub);
                }
            }
        }

        private void PaintFocusBox(Graphics g, RectangleF rect, string modKey, Dictionary<string, object> fc, float sc,
            Color accent, Color surface, Color cTitle, Color cDim, Font fK, Font fMain, Font fSub)
        {
            using (SolidBrush sBr = new SolidBrush(surface))
            using (SolidBrush tBr = new SolidBrush(cTitle))
            using (SolidBrush dBr = new SolidBrush(cDim))
            using (SolidBrush aBr = new SolidBrush(accent))
            using (StringFormat sfOne = SingleLineFmt())
            using (StringFormat sfWrap = MultiLineFmt())
            {
                FillRoundedRect(g, sBr, rect, 12 * sc);
                float p = 10 * sc;
                float ix = rect.Left + p, iy = rect.Top + p, iw = Math.Max(30f, rect.Width - p * 2);
                float kH = fK.GetHeight(g);
                float mainH = fMain.GetHeight(g);
                float subH = fSub.GetHeight(g);
                float safeBottom = rect.Bottom - p * 0.6f;

                if (modKey == "next")
                {
                    g.DrawString(Str(_payload, "nextLabel", "下节课"), fK, dBr, new RectangleF(ix, iy, iw, kH + 2 * sc), sfOne);
                    float ny = iy + kH + 6 * sc;
                    float availName = Math.Max(mainH, safeBottom - subH - ny - 4 * sc);
                    float maxName = Math.Min(availName, mainH * 2.15f);
                    string nm = Str(_payload, "nextName", "最近无课");
                    SizeF ms = g.MeasureString(nm, fMain, (int)Math.Ceiling(iw), sfWrap);
                    float actualNameH = Math.Min(maxName, Math.Max(mainH, ms.Height + 2 * sc));
                    g.DrawString(nm, fMain, tBr, new RectangleF(ix, ny, iw, actualNameH), sfWrap);
                    string sub = Str(_payload, "nextPlace");
                    string tm = Str(_payload, "nextTime");
                    if (!string.IsNullOrEmpty(sub) && !string.IsNullOrEmpty(tm)) { sub += " · " + tm; }
                    else if (string.IsNullOrEmpty(sub)) { sub = tm; }
                    float sy = ny + actualNameH + 4 * sc;
                    if (!string.IsNullOrEmpty(sub) && sy + subH <= rect.Bottom - 3 * sc)
                    {
                        g.DrawString(sub, fSub, aBr, new RectangleF(ix, sy, iw, subH + 2 * sc), sfOne);
                    }
                }
                else if (modKey == "events")
                {
                    List<Dictionary<string, object>> evs = DictList(fc, "events");
                    g.DrawString("日程与考试 (" + evs.Count + ")", fK, dBr, new RectangleF(ix, iy, iw, kH + 2 * sc), sfOne);
                    float ly = iy + kH + 7 * sc;
                    if (evs.Count == 0)
                    {
                        g.DrawString("近期暂无安排", fSub, dBr, new RectangleF(ix, ly, iw, subH + 2 * sc), sfOne);
                        return;
                    }
                    float itemH = mainH + subH + 2 * sc;
                    float stepH = itemH + 6 * sc;
                    float dotSz = 6 * sc;
                    for (int i = 0; i < evs.Count && (ly + itemH <= safeBottom); i++)
                    {
                        Color evCol = ParseColor(Str(evs[i], "color"), accent);
                        using (SolidBrush dotBr = new SolidBrush(evCol))
                        {
                            g.FillEllipse(dotBr, ix, ly + Math.Max(1f, (mainH - dotSz) * 0.5f), dotSz, dotSz);
                        }
                        float tx = ix + dotSz + 6 * sc;
                        float tw = Math.Max(24f, iw - dotSz - 6 * sc);
                        string title = (Bool(Obj(evs[i], "star"), false) ? "★ " : "") + Str(evs[i], "title");
                        g.DrawString(title, fMain, tBr, new RectangleF(tx, ly, tw, mainH + 2 * sc), sfOne);
                        string subLine = Str(evs[i], "time");
                        string evPlace = Str(evs[i], "place");
                        if (!string.IsNullOrEmpty(evPlace))
                        {
                            subLine = string.IsNullOrEmpty(subLine) ? evPlace : (subLine + " · " + evPlace);
                        }
                        g.DrawString(subLine, fSub, dBr, new RectangleF(tx, ly + mainH + 1 * sc, tw, subH + 2 * sc), sfOne);
                        ly += stepH;
                    }
                }
                else if (modKey == "homework")
                {
                    List<Dictionary<string, object>> hws = DictList(fc, "homework");
                    g.DrawString("待交作业 (" + Int(Obj(fc, "hwCount"), hws.Count) + ")", fK, dBr, new RectangleF(ix, iy, iw, kH + 2 * sc), sfOne);
                    float ly = iy + kH + 7 * sc;
                    if (hws.Count == 0)
                    {
                        g.DrawString("作业全部完成 ✓", fSub, dBr, new RectangleF(ix, ly, iw, subH + 2 * sc), sfOne);
                        return;
                    }
                    float itemH = mainH + subH + 2 * sc;
                    float stepH = itemH + 6 * sc;
                    float dotSz = 6 * sc;
                    for (int i = 0; i < hws.Count && (ly + itemH <= safeBottom); i++)
                    {
                        g.FillEllipse(aBr, ix, ly + Math.Max(1f, (mainH - dotSz) * 0.5f), dotSz, dotSz);
                        float tx = ix + dotSz + 6 * sc;
                        float tw = Math.Max(24f, iw - dotSz - 6 * sc);
                        g.DrawString(Str(hws[i], "text"), fMain, tBr, new RectangleF(tx, ly, tw, mainH + 2 * sc), sfOne);
                        g.DrawString(Str(hws[i], "meta"), fSub, dBr, new RectangleF(tx, ly + mainH + 1 * sc, tw, subH + 2 * sc), sfOne);
                        ly += stepH;
                    }
                }
                else
                {
                    List<Dictionary<string, object>> tks = DictList(fc, "tasks");
                    g.DrawString("任务打卡 " + Int(Obj(fc, "taskDoneCount"), 0) + "/" + Int(Obj(fc, "taskTotalCount"), 0), fK, dBr, new RectangleF(ix, iy, iw, kH + 2 * sc), sfOne);
                    float ly = iy + kH + 7 * sc;
                    if (tks.Count == 0)
                    {
                        g.DrawString("暂无待打卡任务", fSub, dBr, new RectangleF(ix, ly, iw, subH + 2 * sc), sfOne);
                        return;
                    }
                    float barH = Math.Max(4f, 4.5f * sc);
                    float itemH = subH + 4 * sc + barH;
                    float stepH = itemH + 7 * sc;
                    for (int i = 0; i < tks.Count && (ly + itemH <= safeBottom); i++)
                    {
                        string tLine = Str(tks[i], "text") + " " + Str(tks[i], "done") + "/" + Str(tks[i], "target") + Str(tks[i], "unit");
                        g.DrawString(tLine, fSub, tBr, new RectangleF(ix, ly, iw, subH + 2 * sc), sfOne);
                        int pct = ClampInt(Int(Obj(tks[i], "pct"), 0), 0, 100);
                        RectangleF track = new RectangleF(ix, ly + subH + 3 * sc, iw, barH);
                        using (SolidBrush trBr = new SolidBrush(Color.FromArgb(40, cDim.R, cDim.G, cDim.B)))
                        {
                            FillRoundedRect(g, trBr, track, barH / 2f);
                        }
                        if (pct > 0)
                        {
                            RectangleF fill = new RectangleF(ix, track.Top, Math.Max(barH, iw * pct / 100f), barH);
                            FillRoundedRect(g, aBr, fill, barH / 2f);
                        }
                        ly += stepH;
                    }
                }
            }
        }

        private static float DrawPill(Graphics g, string txt, Font font, Color fg, Color bg, float anchorX, float y, float sc, bool rightAlign)
        {
            using (StringFormat sf = SingleLineFmt())
            {
                SizeF sz = g.MeasureString(txt, font, 320, sf);
                float px = 7f * sc;
                float py = 2.5f * sc;
                float w = sz.Width + px * 2f;
                float h = sz.Height + py * 2f;
                float x = rightAlign ? (anchorX - w) : anchorX;
                using (SolidBrush bgBr = new SolidBrush(bg))
                using (SolidBrush fgBr = new SolidBrush(fg))
                {
                    FillRoundedRect(g, bgBr, new RectangleF(x, y, w, h), h / 2f);
                    g.DrawString(txt, font, fgBr, x + px, y + py, sf);
                }
                return w;
            }
        }

        private static void FillRoundedRect(Graphics g, Brush br, RectangleF r, float radius)
        {
            using (GraphicsPath p = RoundedPath(r, radius)) { g.FillPath(br, p); }
        }

        private static GraphicsPath RoundedPath(RectangleF r, float radius)
        {
            GraphicsPath p = new GraphicsPath();
            float d = Math.Max(1f, Math.Min(radius * 2f, Math.Min(r.Width, r.Height)));
            p.AddArc(r.Left, r.Top, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Top, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        private string ConfigPath() { return Path.Combine(AppPaths.Root, "widget-config.json"); }
        private string PayloadPath() { return Path.Combine(AppPaths.Root, "widget-payload.json"); }

        private void LoadConfigFromDisk()
        {
            try
            {
                string p = ConfigPath();
                if (File.Exists(p))
                {
                    WinWidgetConfig loaded = _json.Deserialize<WinWidgetConfig>(File.ReadAllText(p, Encoding.UTF8));
                    if (loaded != null) { _cfg = loaded; }
                }
            }
            catch (Exception) { }
        }

        private void SaveConfigToDisk()
        {
            try
            {
                Directory.CreateDirectory(AppPaths.Root);
                File.WriteAllText(ConfigPath(), _json.Serialize(_cfg), new UTF8Encoding(false));
            }
            catch (Exception) { }
        }

        private void LoadPayloadFromDisk()
        {
            try
            {
                string p = PayloadPath();
                if (File.Exists(p))
                {
                    Dictionary<string, object> obj = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(p, Encoding.UTF8));
                    if (obj != null) { _payload = obj; }
                }
            }
            catch (Exception) { }
        }

        private void SavePayloadToDisk(string json)
        {
            try
            {
                Directory.CreateDirectory(AppPaths.Root);
                File.WriteAllText(PayloadPath(), json, new UTF8Encoding(false));
            }
            catch (Exception) { }
        }

        private static string NormKind(string k) { return (k == "today" || k == "next") ? k : "focus"; }
        private static string NormSize(string s) { return (s == "small" || s == "large") ? s : "medium"; }
        private static int ClampInt(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }
        private static Color ParseColor(string hex, Color fallback)
        {
            try
            {
                if (string.IsNullOrEmpty(hex)) { return fallback; }
                return ColorTranslator.FromHtml(hex.StartsWith("#") ? hex : ("#" + hex));
            }
            catch (Exception) { return fallback; }
        }
        private static object Obj(Dictionary<string, object> d, string k) { return (d != null && d.ContainsKey(k)) ? d[k] : null; }
        private static string Str(Dictionary<string, object> d, string k, string def = "")
        {
            object v = Obj(d, k);
            return v == null ? def : Convert.ToString(v);
        }
        private static int Int(object v, int def)
        {
            try { return v == null ? def : Convert.ToInt32(v); } catch (Exception) { return def; }
        }
        private static bool Bool(object v, bool def)
        {
            try { return v == null ? def : Convert.ToBoolean(v); } catch (Exception) { return def; }
        }
        private static Dictionary<string, object> Dict(Dictionary<string, object> d, string k)
        {
            return Obj(d, k) as Dictionary<string, object>;
        }
        private static List<Dictionary<string, object>> DictList(Dictionary<string, object> d, string k)
        {
            List<Dictionary<string, object>> outList = new List<Dictionary<string, object>>();
            IEnumerable arr = Obj(d, k) as IEnumerable;
            if (arr == null || arr is string) { return outList; }
            foreach (object o in arr)
            {
                Dictionary<string, object> item = o as Dictionary<string, object>;
                if (item != null) { outList.Add(item); }
            }
            return outList;
        }
        private static List<string> StrList(Dictionary<string, object> d, string k)
        {
            List<string> outList = new List<string>();
            IEnumerable arr = Obj(d, k) as IEnumerable;
            if (arr == null || arr is string) { return outList; }
            foreach (object o in arr)
            {
                if (o != null) { outList.Add(Convert.ToString(o)); }
            }
            return outList;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && _refreshTimer != null)
            {
                _refreshTimer.Stop();
                _refreshTimer.Dispose();
                _refreshTimer = null;
            }
            base.Dispose(disposing);
        }
    }
}
