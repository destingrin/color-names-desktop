//! The screen's own eyedropper.
//!
//! Chromium's pipette, inside its color popup, answers "the user canceled the selection" at once
//! under WebView2, so the pixel is read here instead. Picking is meant for the screen *outside* the
//! window: a low-level mouse hook takes the click before it lands in whatever program lies
//! underneath, and a small round always-on-top window, its middle on the pointer, shows the
//! place magnified, as the picker inside WebView2's colour dialog does.
//!
//! The hook lives on a thread of its own with its own message loop, because a low-level hook is
//! only called while the thread that installed it pumps messages.

use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU8, Ordering};
use std::sync::{Mutex, Once, OnceLock};
use std::thread;

use serde::Serialize;

use crate::{Point, DPI_PER_MONITOR_V2};

// ---------------------------------------------------------------- the session's state

/// A session is being picked: the hook swallows the buttons and the loupe follows the pointer.
static PICKING: AtomicBool = AtomicBool::new(false);
/// The hook thread should keep looping.
static ALIVE: AtomicBool = AtomicBool::new(false);
/// A swallowed press still to be looked at: 0 none, 1 left, 2 right.
static PRESS_PENDING: AtomicU8 = AtomicU8::new(0);
/// 0 pending, 1 installed, 2 failed.
static HOOK_STATE: AtomicU8 = AtomicU8::new(0);
/// The window whose inside is not ours to pick.
static TARGET: AtomicIsize = AtomicIsize::new(0);
/// Presses swallowed while picking: a press is what counts, the release is not.
static LEFT_CLICKS: AtomicU32 = AtomicU32::new(0);
static RIGHT_CLICKS: AtomicU32 = AtomicU32::new(0);
/// A press was swallowed and its release is still to come: that release is swallowed too, even
/// after picking has ended, so it cannot land in the program underneath.
static LEFT_OPEN: AtomicBool = AtomicBool::new(false);
static RIGHT_OPEN: AtomicBool = AtomicBool::new(false);
static MIDDLE_OPEN: AtomicBool = AtomicBool::new(false);
/// The colour under the pointer at the very moment of the press, and whether that place was on
/// this app's window. The pointer can walk on before the page looks: the press is what counts.
static PRESS_COLOR: AtomicU32 = AtomicU32::new(0);
static PRESS_HAS: AtomicBool = AtomicBool::new(false);
static PRESS_INSIDE: AtomicBool = AtomicBool::new(false);
static PRESS_X: AtomicU32 = AtomicU32::new(0);
static PRESS_Y: AtomicU32 = AtomicU32::new(0);

pub const GRID: i32 = 9;

/// The screen around the pointer, copied while the loupe is out of the way: the loupe follows
/// the pointer's middle, so it covers the very place it reads.
struct Capture {
    dc: isize,
    _bitmap: isize,
}

static CAPTURE: OnceLock<Capture> = OnceLock::new();

/// The picking this is: a new one takes a new copy of the screen.
static SESSION: AtomicU32 = AtomicU32::new(0);

/// The screen as it was when the picking began, one copy per picking: the loupe follows the
/// pointer within it instead of reading the live screen, which its own circle would cover.
struct Snapshot {
    dc: isize,
    bitmap: isize,
    x: i32,
    y: i32,
    session: u32,
}

static SNAPSHOT: OnceLock<Mutex<Snapshot>> = OnceLock::new();

/// When the picking began, on the clock the hook's events are stamped with: a press that
/// happened before it is the click that began the picking, not a choice.
static STARTED: AtomicU32 = AtomicU32::new(0);

/// The loupe's own surface, a 32-bit bitmap drawn every frame and handed to the window whole:
/// that is what lets the circle's edge be soft instead of stepped.
struct Surface {
    dc: isize,
    bitmap: isize,
    bits: usize,
    side: i32,
}

static SURFACE: OnceLock<Mutex<Surface>> = OnceLock::new();

#[derive(Serialize)]
pub struct Probe {
    /// The pointer, in the screen's own pixels.
    pub x: i32,
    pub y: i32,
    /// The pixel under it.
    pub hex: String,
    /// Whether the pointer is over this app's window: there is nothing to pick there.
    pub inside: bool,
    /// Presses taken by the hook since the session began.
    pub left: u32,
    pub right: u32,
    pub escape: bool,
    /// 1 once the hook is in place, 2 if it could not be.
    pub hook: u8,
    /// The colour under the pointer at the moment of the last press, taken by the hook itself.
    /// Empty until a press happens.
    pub press: String,
    /// Whether that press landed on this app's window: the colour is still what was under it.
    pub press_inside: bool,
    pub press_x: i32,
    pub press_y: i32,
}

// ---------------------------------------------------------------- the screen

fn sample(x: i32, y: i32) -> Option<u32> {
    unsafe {
        let dc = GetDC(0);
        if dc == 0 {
            return None;
        }
        let color = GetPixel(dc, x, y);
        ReleaseDC(0, dc);
        if color == 0xFFFF_FFFF {
            None
        } else {
            // COLORREF is 0x00BBGGRR
            Some(color)
        }
    }
}

fn hex_of(color: u32) -> String {
    let r = color & 0xFF;
    let g = (color >> 8) & 0xFF;
    let b = (color >> 16) & 0xFF;
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn cursor() -> Option<Point> {
    unsafe {
        let mut at = Point { x: 0, y: 0 };
        if GetCursorPos(&mut at) == 0 {
            None
        } else {
            Some(at)
        }
    }
}

/// Whether the pointer rests on this app's window, frame and all.
fn inside(at: Point) -> bool {
    let hwnd = TARGET.load(Ordering::Relaxed);
    if hwnd == 0 {
        return false;
    }
    unsafe {
        if IsIconic(hwnd) != 0 {
            return false;
        }
        let mut rect: Rect = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return false;
        }
        at.x >= rect.left && at.x < rect.right && at.y >= rect.top && at.y < rect.bottom
    }
}

/// The screen's scale where the pointer is, so the loupe is the same size to the eye on every
/// monitor.
fn scale_at(at: Point) -> f64 {
    unsafe {
        let monitor = MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST);
        if monitor == 0 {
            return 1.0;
        }
        let mut dx = 96u32;
        let mut dy = 96u32;
        if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) != 0 {
            return 1.0;
        }
        (dx as f64 / 96.0).clamp(0.5, 4.0)
    }
}

// ---------------------------------------------------------------- the commands

/// The window no picking may happen over. It is handed over once, at startup, on the main
/// thread: asking for it again from a command means a dispatch that can wait on the main thread.
pub fn set_target(hwnd: isize) {
    TARGET.store(hwnd, Ordering::Relaxed);
}

#[tauri::command]
pub fn pick_start() -> Option<(u32, u32)> {
    LEFT_CLICKS.store(0, Ordering::Relaxed);
    RIGHT_CLICKS.store(0, Ordering::Relaxed);
    LEFT_OPEN.store(false, Ordering::Relaxed);
    RIGHT_OPEN.store(false, Ordering::Relaxed);
    MIDDLE_OPEN.store(false, Ordering::Relaxed);
    PRESS_HAS.store(false, Ordering::Relaxed);
    PRESS_PENDING.store(0, Ordering::Relaxed);
    PICKING.store(true, Ordering::Relaxed);
    STARTED.store(unsafe { GetTickCount64() } as u32, Ordering::Relaxed);
    SESSION.fetch_add(1, Ordering::Relaxed);
    // The hook is put up once and then stays up: installing and removing it around every session
    // left a moment in which a press belonged to neither hook, and a click could go missing.
    if !ALIVE.swap(true, Ordering::Relaxed) {
        thread::spawn(session);
    }
    if HOOK_STATE.load(Ordering::Relaxed) == 2 {
        return None;
    }
    // The counters the page starts from must be the hook's own: a press left over from an earlier
    // session could otherwise pass for this one's, or hide it.
    Some((0, 0))
}

#[tauri::command]
pub fn pick_stop() {
    // The hook stays, so the release that belongs to the last press is still swallowed by it.
    PICKING.store(false, Ordering::Relaxed);
}

/// Runs off the main thread on purpose: a command that blocks while the webview waits on it is a
/// frozen window, and this one reads pixels and window rects from the desktop.
///
/// Reading a pixel off the desktop is the expensive part, so the page says whether it wants it:
/// it draws the colour from the loupe and needs only the counters, the position and the window.
#[tauri::command]
pub async fn pick_probe(hex: Option<bool>) -> Option<Probe> {
    unsafe {
        let was = SetThreadDpiAwarenessContext(DPI_PER_MONITOR_V2);
        let probe = probe_now(hex.unwrap_or(true));
        if was != 0 {
            SetThreadDpiAwarenessContext(was);
        }
        probe
    }
}

fn probe_now(wants_hex: bool) -> Option<Probe> {
    let at = cursor()?;
    let hex = if wants_hex {
        sample(at.x, at.y).map(hex_of).unwrap_or_default()
    } else {
        String::new()
    };
    Some(Probe {
        x: at.x,
        y: at.y,
        hex,
        inside: inside(at),
        left: LEFT_CLICKS.load(Ordering::Relaxed),
        right: RIGHT_CLICKS.load(Ordering::Relaxed),
        escape: unsafe { (GetAsyncKeyState(VK_ESCAPE) as u16) & 0x8000 != 0 },
        hook: HOOK_STATE.load(Ordering::Relaxed),
        press: if PRESS_HAS.load(Ordering::Relaxed) {
            hex_of(PRESS_COLOR.load(Ordering::Relaxed))
        } else {
            String::new()
        },
        press_inside: PRESS_INSIDE.load(Ordering::Relaxed),
        press_x: PRESS_X.load(Ordering::Relaxed) as i32,
        press_y: PRESS_Y.load(Ordering::Relaxed) as i32,
    })
}

/// Whether the press happened before the picking began: the click that began it can reach the
/// hook after pick_start has already run, and it is not a choice.
unsafe fn stale(lparam: isize) -> bool {
    // MSLLHOOKSTRUCT: the point, the wheel data, the flags, then the time
    let time = *((lparam as *const u8).add(16) as *const u32);
    (time.wrapping_sub(STARTED.load(Ordering::Relaxed)) as i32) < 0
}

/// Remembers where a swallowed press happened, and does nothing else: the hook runs on borrowed
/// time, and Windows quietly drops a hook that lingers. Reading the pixel and the window's rect is
/// left to the loop, which does it a frame later from the press's own point.
unsafe fn note_press(lparam: isize, kind: u8) {
    // MSLLHOOKSTRUCT begins with the point, in the screen's own pixels
    let at = *(lparam as *const Point);
    PRESS_X.store(at.x as u32, Ordering::Relaxed);
    PRESS_Y.store(at.y as u32, Ordering::Relaxed);
    PRESS_PENDING.store(kind, Ordering::Relaxed);
}

/// Looks at the press the hook saw, from the loop. The colour is written before the press is
/// counted, so the page can never read a press and find no colour with it.
unsafe fn settle_press() {
    let kind = PRESS_PENDING.swap(0, Ordering::Relaxed);
    if kind == 0 {
        return;
    }
    let at = Point {
        x: PRESS_X.load(Ordering::Relaxed) as i32,
        y: PRESS_Y.load(Ordering::Relaxed) as i32,
    };
    let color = sample(at.x, at.y);
    PRESS_COLOR.store(color.unwrap_or(0), Ordering::Relaxed);
    PRESS_HAS.store(color.is_some(), Ordering::Relaxed);
    PRESS_INSIDE.store(inside(at), Ordering::Relaxed);
    if kind == 1 {
        LEFT_CLICKS.fetch_add(1, Ordering::Relaxed);
    } else {
        RIGHT_CLICKS.fetch_add(1, Ordering::Relaxed);
    }
}

// ---------------------------------------------------------------- the hook

unsafe extern "system" fn mouse_proc(code: i32, wparam: usize, lparam: isize) -> isize {
    if code >= 0 {
        let picking = PICKING.load(Ordering::Relaxed);
        match wparam as u32 {
            WM_LBUTTONDOWN if picking => {
                if stale(lparam) {
                    return CallNextHookEx(0, code, wparam, lparam);
                }
                note_press(lparam, 1);
                LEFT_OPEN.store(true, Ordering::Relaxed);
                return 1;
            }
            WM_LBUTTONUP if picking || LEFT_OPEN.load(Ordering::Relaxed) => {
                LEFT_OPEN.store(false, Ordering::Relaxed);
                return 1;
            }
            WM_RBUTTONDOWN if picking => {
                if stale(lparam) {
                    return CallNextHookEx(0, code, wparam, lparam);
                }
                note_press(lparam, 2);
                RIGHT_OPEN.store(true, Ordering::Relaxed);
                return 1;
            }
            WM_RBUTTONUP if picking || RIGHT_OPEN.load(Ordering::Relaxed) => {
                RIGHT_OPEN.store(false, Ordering::Relaxed);
                return 1;
            }
            WM_MBUTTONDOWN if picking => {
                MIDDLE_OPEN.store(true, Ordering::Relaxed);
                return 1;
            }
            WM_MBUTTONUP if picking || MIDDLE_OPEN.load(Ordering::Relaxed) => {
                MIDDLE_OPEN.store(false, Ordering::Relaxed);
                return 1;
            }
            WM_MOUSEWHEEL | WM_MOUSEHWHEEL if picking => return 1,
            _ => {}
        }
    }
    CallNextHookEx(0, code, wparam, lparam)
}

/// Two threads, not one: the hook is called on the thread that runs the message loop, and it must
/// answer at once. Painting the loupe on that same thread meant every mouse move waited for a
/// frame, and the whole desktop felt slow whenever the pipette was on.
fn session() {
    thread::spawn(|| unsafe { hook_loop() });
    thread::spawn(|| unsafe { loupe_loop() });
}

/// Installs the hook and then does nothing but pump: the callback only writes a note, and the
/// loupe's frames are drawn elsewhere.
unsafe fn hook_loop() {
    let was = SetThreadDpiAwarenessContext(DPI_PER_MONITOR_V2);
    let hook = SetWindowsHookExW(WH_MOUSE_LL, mouse_proc, GetModuleHandleW(std::ptr::null()), 0);
    if hook == 0 {
        HOOK_STATE.store(2, Ordering::Relaxed);
        PICKING.store(false, Ordering::Relaxed);
        ALIVE.store(false, Ordering::Relaxed);
        if was != 0 {
            SetThreadDpiAwarenessContext(was);
        }
        return;
    }
    HOOK_STATE.store(1, Ordering::Relaxed);

    while ALIVE.load(Ordering::Relaxed) {
        let ready = MsgWaitForMultipleObjectsEx(0, std::ptr::null(), 15, QS_ALLINPUT, 0);
        if ready == 0 {
            pump();
        }
    }

    UnhookWindowsHookEx(hook);
    HOOK_STATE.store(0, Ordering::Relaxed);
    if was != 0 {
        SetThreadDpiAwarenessContext(was);
    }
}

/// How often the loupe may be redrawn. A loupe that redraws on every mouse message redraws
/// hundreds of times a second, and a screenshot is read for each of them.
const FRAME_MS: u64 = 33;

/// Owns the loupe window and draws it, while the hook keeps to itself.
unsafe fn loupe_loop() {
    let was = SetThreadDpiAwarenessContext(DPI_PER_MONITOR_V2);
    let loupe = create_loupe();
    let mut shown = false;
    let mut last = Point { x: 0, y: 0 };
    let mut drawn = 0u64;

    while ALIVE.load(Ordering::Relaxed) {
        // a timed wait, not a blocking one: the loop must also wake up to hide the loupe
        let ready = MsgWaitForMultipleObjectsEx(0, std::ptr::null(), 15, QS_ALLINPUT, 0);
        if ready == 0 {
            pump();
        }
        if PICKING.load(Ordering::Relaxed) {
            settle_press();
            let now = GetTickCount64();
            if now.saturating_sub(drawn) >= FRAME_MS {
                drawn = now;
                follow(loupe, &mut shown, &mut last);
            }
        } else if shown {
            ShowWindow(loupe, SW_HIDE);
            shown = false;
        }
    }

    if loupe != 0 {
        DestroyWindow(loupe);
    }
    if was != 0 {
        SetThreadDpiAwarenessContext(was);
    }
}


unsafe fn pump() {
    let mut msg: Msg = std::mem::zeroed();
    while PeekMessageW(&mut msg, 0, 0, 0, PM_REMOVE) != 0 {
        DispatchMessageW(&msg);
    }
}

// ---------------------------------------------------------------- the loupe

fn class_name() -> &'static [u16] {
    static NAME: OnceLock<Vec<u16>> = OnceLock::new();
    NAME.get_or_init(|| "color-names-loupe\0".encode_utf16().collect())
}

static REGISTER: Once = Once::new();
static REGISTERED: AtomicBool = AtomicBool::new(false);

unsafe extern "system" fn loupe_proc(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize {
    match msg {
        // the pointer is never ours to take: the hook has the buttons, and the loupe has no page
        WM_NCHITTEST => HTTRANSPARENT,
        WM_ERASEBKGND => 1,
        WM_MOUSEACTIVATE => MA_NOACTIVATE,
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn create_loupe() -> isize {
    REGISTER.call_once(|| unsafe {
        let class = WndClassW {
            style: 0,
            lpfn_wnd_proc: Some(loupe_proc),
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: GetModuleHandleW(std::ptr::null()),
            h_icon: 0,
            h_cursor: LoadCursorW(0, IDC_ARROW),
            hbr_background: 0,
            lpsz_menu_name: std::ptr::null(),
            lpsz_class_name: class_name().as_ptr(),
        };
        REGISTERED.store(RegisterClassW(&class) != 0, Ordering::Relaxed);
    });
    if !REGISTERED.load(Ordering::Relaxed) {
        return 0;
    }
    unsafe {
        let loupe = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
            class_name().as_ptr(),
            class_name().as_ptr(),
            WS_POPUP,
            0,
            0,
            1,
            1,
            0,
            0,
            GetModuleHandleW(std::ptr::null()),
            0,
        );
        // The loupe stays capturable on purpose: a picker that is invisible to screenshots
        // would be both unhelpful to the user and impossible to check.
        loupe
    }
}

/// Puts the loupe over the pointer, its middle on the pixel it reads, and draws it: the pixel
/// under the pointer is the middle of the grid, as in the picker WebView2 shows.
unsafe fn follow(loupe: isize, shown: &mut bool, last: &mut Point) {
    let at = match cursor() {
        Some(at) => at,
        None => return,
    };
    // also over this app's own window: a left click there picks what the loupe shows
    if loupe == 0 {
        if *shown {
            ShowWindow(loupe, SW_HIDE);
            *shown = false;
        }
        return;
    }
    // the pointer has not moved and the frame is the one already on screen: nothing to redraw
    if *shown && at.x == last.x && at.y == last.y {
        return;
    }

    let scale = scale_at(at);
    let cell = ((100.0 / GRID as f64) * scale).round().max(4.0) as i32;
    let side = cell * GRID;

    // the screen is read from the copy taken when the picking began: the loupe stands over the
    // very place it reads, so a live read would magnify itself, and hiding it for every read is
    // what the eye saw as the frame blinking back to the screen
    let screen = GetDC(0);
    if screen == 0 {
        return;
    }
    let snapshot = SNAPSHOT.get_or_init(|| {
        Mutex::new(Snapshot {
            dc: 0,
            bitmap: 0,
            x: 0,
            y: 0,
            session: u32::MAX,
        })
    });
    let mut snapshot = snapshot.lock().unwrap_or_else(|error| error.into_inner());
    if snapshot.session != SESSION.load(Ordering::Relaxed) && *shown {
        ShowWindow(loupe, SW_HIDE);
    }
    snapshot.fresh(screen);
    let capture = CAPTURE.get_or_init(|| {
        let dc = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, GRID, GRID);
        SelectObject(dc, bitmap);
        Capture {
            dc,
            _bitmap: bitmap,
        }
    });
    BitBlt(
        capture.dc,
        0,
        0,
        GRID,
        GRID,
        snapshot.dc,
        at.x - snapshot.x - GRID / 2,
        at.y - snapshot.y - GRID / 2,
        SRCCOPY,
    );

    // the middle of the window is the pointer: the pixel it reads is the one at the centre
    let x = at.x - side / 2;
    let y = at.y - side / 2;

    let surface = SURFACE.get_or_init(|| {
        Mutex::new(Surface {
            dc: 0,
            bitmap: 0,
            bits: 0,
            side: 0,
        })
    });
    let mut surface = surface.lock().unwrap_or_else(|error| error.into_inner());
    surface.ready(screen, side);
    surface.draw(capture, cell);

    let mut dst = Point { x, y };
    let mut src = Point { x: 0, y: 0 };
    let mut size = Size { cx: side, cy: side };
    let mut blend = BlendFunction {
        blend_op: AC_SRC_OVER,
        blend_flags: 0,
        source_constant_alpha: 255,
        alpha_format: AC_SRC_ALPHA,
    };
    UpdateLayeredWindow(
        loupe,
        screen,
        &mut dst,
        &mut size,
        surface.dc,
        &mut src,
        0,
        &mut blend,
        ULW_ALPHA,
    );
    ReleaseDC(0, screen);
    ShowWindow(loupe, SW_SHOWNOACTIVATE);
    *shown = true;
    *last = at;
}

impl Surface {
    /// Makes the surface the window's size; it is made once per size and kept.
    unsafe fn ready(&mut self, screen: isize, side: i32) {
        if self.side == side && self.dc != 0 {
            return;
        }
        if self.dc == 0 {
            self.dc = CreateCompatibleDC(screen);
        }
        if self.bitmap != 0 {
            DeleteObject(self.bitmap);
        }
        let mut info: BitmapInfo = std::mem::zeroed();
        info.header.size = std::mem::size_of::<BitmapInfoHeader>() as u32;
        info.header.width = side;
        info.header.height = -side; // top down: row 0 is the top
        info.header.planes = 1;
        info.header.depth = 32;
        info.header.compression = BI_RGB;
        let mut bits: *mut u8 = std::ptr::null_mut();
        self.bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &mut bits, 0, 0);
        SelectObject(self.dc, self.bitmap);
        self.bits = bits as usize;
        self.side = side;
    }

    /// The grid of magnified pixels, the lines between the cells, the cell the colour comes
    /// from, and the circle it all sits in.
    unsafe fn draw(&mut self, capture: &Capture, cell: i32) {
        let side = self.side;
        SetStretchBltMode(self.dc, COLORONCOLOR);
        StretchBlt(self.dc, 0, 0, side, side, capture.dc, 0, 0, GRID, GRID, SRCCOPY);

        let pixels = self.bits as *mut u8;
        let mid = side as f32 / 2.0;
        let radius = mid - 1.0;
        let cell_f = cell as f32;
        let centre = (GRID / 2) as f32 * cell_f;
        for y in 0..side {
            for x in 0..side {
                let i = ((y * side + x) * 4) as usize;
                let mut b = *pixels.add(i) as f32;
                let mut g = *pixels.add(i + 1) as f32;
                let mut r = *pixels.add(i + 2) as f32;

                // the lines between the cells, as the browser's own picker has them
                if x % cell == 0 || y % cell == 0 {
                    let t = 0.35;
                    r = r * (1.0 - t) + 154.0 * t;
                    g = g * (1.0 - t) + 154.0 * t;
                    b = b * (1.0 - t) + 154.0 * t;
                }

                // the cell the colour comes from: a light square with a dark one inside it
                let cx = x as f32 - centre;
                let cy = y as f32 - centre;
                if cx >= 0.0 && cy >= 0.0 && cx < cell_f && cy < cell_f {
                    let edge = cx < 1.0 || cy < 1.0 || cx >= cell_f - 1.0 || cy >= cell_f - 1.0;
                    let inner = cx < 2.0 || cy < 2.0 || cx >= cell_f - 2.0 || cy >= cell_f - 2.0;
                    if edge {
                        r = 245.0;
                        g = 245.0;
                        b = 245.0;
                    } else if inner {
                        r = 40.0;
                        g = 40.0;
                        b = 40.0;
                    }
                }

                // the circle, its edge soft, and a dark rim just inside it
                let dx = x as f32 + 0.5 - mid;
                let dy = y as f32 + 0.5 - mid;
                let d = (dx * dx + dy * dy).sqrt();
                let alpha = (radius - d + 0.5).clamp(0.0, 1.0);
                if d > radius - 1.5 {
                    let t = ((d - (radius - 1.5)) / 1.5).clamp(0.0, 1.0) * 0.8;
                    r = r * (1.0 - t) + 24.0 * t;
                    g = g * (1.0 - t) + 24.0 * t;
                    b = b * (1.0 - t) + 24.0 * t;
                }

                // premultiplied, as a layered window takes it
                *pixels.add(i) = (b * alpha) as u8;
                *pixels.add(i + 1) = (g * alpha) as u8;
                *pixels.add(i + 2) = (r * alpha) as u8;
                *pixels.add(i + 3) = (alpha * 255.0) as u8;
            }
        }
    }
}

impl Snapshot {
    /// Copies the screen once per picking: the loupe follows the pointer within this copy, not
    /// the live screen, which its own circle covers - so it can stay in sight, steady.
    unsafe fn fresh(&mut self, screen: isize) {
        let session = SESSION.load(Ordering::Relaxed);
        if self.session == session || screen == 0 {
            return;
        }
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if width <= 0 || height <= 0 {
            return;
        }
        if self.dc == 0 {
            self.dc = CreateCompatibleDC(screen);
        }
        self.bitmap = CreateCompatibleBitmap(screen, width, height);
        let previous = SelectObject(self.dc, self.bitmap);
        if previous != 0 {
            DeleteObject(previous);
        }
        BitBlt(self.dc, 0, 0, width, height, screen, x, y, SRCCOPY);
        self.x = x;
        self.y = y;
        self.session = session;
    }
}

// ---------------------------------------------------------------- Win32

const WH_MOUSE_LL: i32 = 14;
const WM_NCHITTEST: u32 = 0x0084;
const WM_ERASEBKGND: u32 = 0x0014;

const WM_MOUSEACTIVATE: u32 = 0x0021;
const WM_LBUTTONDOWN: u32 = 0x0201;
const WM_LBUTTONUP: u32 = 0x0202;
const WM_RBUTTONDOWN: u32 = 0x0204;
const WM_RBUTTONUP: u32 = 0x0205;
const WM_MBUTTONDOWN: u32 = 0x0207;
const WM_MBUTTONUP: u32 = 0x0208;
const WM_MOUSEWHEEL: u32 = 0x020A;
const WM_MOUSEHWHEEL: u32 = 0x020E;
const HTTRANSPARENT: isize = -1;
const MA_NOACTIVATE: isize = 3;
const VK_ESCAPE: i32 = 0x1B;
const QS_ALLINPUT: u32 = 0x04FF;
const PM_REMOVE: u32 = 0x0001;

const SW_HIDE: i32 = 0;
const WS_POPUP: u32 = 0x8000_0000;
const WS_EX_TOPMOST: u32 = 0x0000_0008;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
const WS_EX_LAYERED: u32 = 0x0008_0000;

const SW_SHOWNOACTIVATE: i32 = 4;
const SM_XVIRTUALSCREEN: i32 = 76;
const SM_YVIRTUALSCREEN: i32 = 77;
const SM_CXVIRTUALSCREEN: i32 = 78;
const SM_CYVIRTUALSCREEN: i32 = 79;
const IDC_ARROW: isize = 32512;
const MONITOR_DEFAULTTONEAREST: u32 = 2;
const MDT_EFFECTIVE_DPI: i32 = 0;

const SRCCOPY: u32 = 0x00CC_0020;
const COLORONCOLOR: i32 = 3;
const ULW_ALPHA: u32 = 0x0000_0002;
const AC_SRC_OVER: u8 = 0x00;
const AC_SRC_ALPHA: u8 = 0x01;
const DIB_RGB_COLORS: u32 = 0;
const BI_RGB: u32 = 0;

#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}



#[repr(C)]
struct Msg {
    hwnd: isize,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt: Point,
    private: u32,
}

#[repr(C)]
struct Size {
    cx: i32,
    cy: i32,
}

#[repr(C)]
struct BlendFunction {
    blend_op: u8,
    blend_flags: u8,
    source_constant_alpha: u8,
    alpha_format: u8,
}

#[repr(C)]
struct BitmapInfoHeader {
    size: u32,
    width: i32,
    height: i32,
    planes: u16,
    depth: u16,
    compression: u32,
    size_image: u32,
    x_pels: i32,
    y_pels: i32,
    used: u32,
    important: u32,
}

#[repr(C)]
struct BitmapInfo {
    header: BitmapInfoHeader,
    colors: [u32; 3],
}

#[repr(C)]
struct WndClassW {
    style: u32,
    lpfn_wnd_proc: Option<unsafe extern "system" fn(isize, u32, usize, isize) -> isize>,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
}

#[link(name = "user32")]
extern "system" {
    fn GetDC(hwnd: isize) -> isize;
    fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
    fn GetCursorPos(point: *mut Point) -> i32;
    fn SetThreadDpiAwarenessContext(context: isize) -> isize;
    fn GetWindowRect(hwnd: isize, rect: *mut Rect) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn GetAsyncKeyState(key: i32) -> i16;
    fn SetWindowsHookExW(
        id: i32,
        proc: unsafe extern "system" fn(i32, usize, isize) -> isize,
        module: isize,
        thread: u32,
    ) -> isize;
    fn UnhookWindowsHookEx(hook: isize) -> i32;
    fn CallNextHookEx(hook: isize, code: i32, wparam: usize, lparam: isize) -> isize;
    fn RegisterClassW(class: *const WndClassW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class: *const u16,
        name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: isize,
        menu: isize,
        instance: isize,
        param: isize,
    ) -> isize;
    fn DestroyWindow(hwnd: isize) -> i32;
    fn ShowWindow(hwnd: isize, cmd: i32) -> i32;

    fn GetTickCount64() -> u64;


    fn DefWindowProcW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize;
    fn PeekMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32, remove: u32) -> i32;
    fn DispatchMessageW(msg: *const Msg) -> isize;
    fn MsgWaitForMultipleObjectsEx(
        count: u32,
        handles: *const isize,
        millis: u32,
        mask: u32,
        flags: u32,
    ) -> u32;


    fn LoadCursorW(instance: isize, name: isize) -> isize;
    fn MonitorFromPoint(point: Point, flags: u32) -> isize;
    fn GetSystemMetrics(index: i32) -> i32;
    fn UpdateLayeredWindow(
        hwnd: isize,
        dst: isize,
        dst_pos: *const Point,
        size: *const Size,
        src: isize,
        src_pos: *const Point,
        color_key: u32,
        blend: *const BlendFunction,
        flags: u32,
    ) -> i32;
}

#[link(name = "gdi32")]
extern "system" {
    fn GetPixel(hdc: isize, x: i32, y: i32) -> u32;
    fn CreateCompatibleDC(hdc: isize) -> isize;
    fn CreateCompatibleBitmap(hdc: isize, width: i32, height: i32) -> isize;
    fn SelectObject(hdc: isize, obj: isize) -> isize;
    fn DeleteObject(obj: isize) -> i32;
    fn BitBlt(
        dst: isize,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        src: isize,
        src_x: i32,
        src_y: i32,
        rop: u32,
    ) -> i32;
    fn StretchBlt(
        dst: isize,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        src: isize,
        src_x: i32,
        src_y: i32,
        src_w: i32,
        src_h: i32,
        rop: u32,
    ) -> i32;
    fn SetStretchBltMode(hdc: isize, mode: i32) -> i32;
    fn CreateDIBSection(
        hdc: isize,
        info: *const BitmapInfo,
        usage: u32,
        bits: *mut *mut u8,
        section: isize,
        offset: u32,
    ) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> isize;
}

#[link(name = "shcore")]
extern "system" {
    fn GetDpiForMonitor(monitor: isize, kind: i32, x: *mut u32, y: *mut u32) -> i32;
}
