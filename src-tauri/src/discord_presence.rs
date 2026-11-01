// Discord Rich Presence integration.
//
// Shows what the user is doing in the launcher inside their Discord
// profile ("Playing <Build name>", "Editing a theme", "Browsing the
// marketplace", ...). This talks to the local Discord client over its
// IPC socket/named pipe only -- no network request ever leaves the
// machine, so it works fine under this app's restricted egress list.
//
// >>> SET YOUR OWN DISCORD APPLICATION ID BELOW (see CLIENT_ID). <<<
// Rich Presence is tied to a Discord "Application" that you register
// for free at https://discord.com/developers/applications -- create
// one (any name, e.g. "Dream Future Launcher"), copy its "Application
// ID" from the General Information page, and paste it into CLIENT_ID.
// If you also want the small/large presence images (the launcher icon
// shown next to your name), upload them under that application's
// "Rich Presence" -> "Art Assets" tab using the same asset keys used
// below (LARGE_IMAGE_KEY) -- otherwise Discord just shows no image,
// which is harmless.
//
// If Discord isn't running, or the user has "Display current activity
// as a status message" turned off, every call here simply fails
// quietly and is retried later -- it never surfaces an error to the
// rest of the app or blocks anything.

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Replace with your own Discord Application ID (see module comment above).
/// This placeholder is not a real, usable application -- until it's
/// replaced, connect() will simply fail (harmlessly, silently, forever)
/// and the rest of the launcher works exactly as before.
const CLIENT_ID: &str = "1565630445469573241";

/// Asset key uploaded under the Discord application's Rich Presence ->
/// Art Assets tab. Purely cosmetic -- if it doesn't exist Discord just
/// renders the activity without a large image.
const LARGE_IMAGE_KEY: &str = "launcher_icon";
const LARGE_IMAGE_TEXT: &str = "Dream Future Launcher";

#[derive(Debug, Clone)]
pub struct PresenceState {
    /// Top line, e.g. "Playing SkyBlock Reforged" or "Editing a theme".
    pub details: Option<String>,
    /// Second line, e.g. "Minecraft 1.21.1" or the theme's name.
    pub state: Option<String>,
    /// Unix seconds this activity started -- Discord renders a running
    /// "elapsed" timer from it. Callers in this file always fill this in
    /// with "now" (see `update()` below) so the timer restarts on every
    /// activity change, matching how Discord presences normally behave.
    pub since: Option<i64>,
}

enum PresenceCommand {
    Update(PresenceState),
    Clear,
    SetEnabled(bool),
}

// `mpsc::Sender` is `Send` but not `Sync`, so it can't sit directly behind
// a shared `OnceLock` reference used from multiple Tauri command threads --
// wrapping it in a `Mutex` is just to satisfy that, not for any real
// contention (each call only holds the lock for the instant it takes to
// push one command onto the channel).
fn send_command(command: PresenceCommand) {
    static SENDER: OnceLock<Mutex<Sender<PresenceCommand>>> = OnceLock::new();
    // Lazily spins up the background IPC thread on first use, seeded with
    // `enabled = true`; callers that loaded a persisted "disabled" setting
    // should immediately follow this with SetEnabled(false) (init() does).
    let sender = SENDER.get_or_init(|| {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || run(rx));
        Mutex::new(tx)
    });
    if let Ok(guard) = sender.lock() {
        let _ = guard.send(command);
    }
}

fn now_unix() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Called once at app startup with whatever the persisted setting says.
pub fn init(enabled: bool) {
    send_command(PresenceCommand::SetEnabled(enabled));
}

/// Push a new activity. Cheap to call often (page navigation, instance
/// launch/exit, etc.) -- it just posts to a channel; the IPC work happens
/// on the background thread.
pub fn update(details: Option<String>, state: Option<String>) {
    send_command(PresenceCommand::Update(PresenceState { details, state, since: Some(now_unix()) }));
}

/// Drop back to no activity (e.g. user disabled the feature).
pub fn clear() {
    send_command(PresenceCommand::Clear);
}

pub fn set_enabled(enabled: bool) {
    send_command(PresenceCommand::SetEnabled(enabled));
}

fn apply(client: &mut DiscordIpcClient, presence: &PresenceState) -> Result<(), Box<dyn std::error::Error>> {
    let mut builder = activity::Activity::new();
    if let Some(details) = presence.details.as_deref() {
        builder = builder.details(details);
    }
    if let Some(state) = presence.state.as_deref() {
        builder = builder.state(state);
    }
    if let Some(since) = presence.since {
        builder = builder.timestamps(activity::Timestamps::new().start(since));
    }
    builder = builder.assets(activity::Assets::new().large_image(LARGE_IMAGE_KEY).large_text(LARGE_IMAGE_TEXT));
    client.set_activity(builder)
}

/// Background loop: owns the actual IPC connection, reconnects with a
/// backoff when Discord isn't reachable, and re-applies the last
/// requested state once a (re)connection succeeds. Runs for the whole
/// lifetime of the app; there's no shutdown command because there's
/// nothing unsafe about the process dying with the thread still parked.
fn run(receiver: Receiver<PresenceCommand>) {
    let mut client: Option<DiscordIpcClient> = None;
    let mut enabled = true;
    let mut last_state: Option<PresenceState> = None;
    let mut last_attempt = Instant::now() - Duration::from_secs(60);
    const RETRY_EVERY: Duration = Duration::from_secs(15);

    loop {
        match receiver.recv_timeout(Duration::from_millis(400)) {
            Ok(PresenceCommand::Update(state)) => last_state = Some(state),
            Ok(PresenceCommand::Clear) => {
                last_state = None;
                if let Some(c) = client.as_mut() {
                    let _ = c.clear_activity();
                }
            }
            Ok(PresenceCommand::SetEnabled(value)) => {
                enabled = value;
                if !enabled {
                    if let Some(mut c) = client.take() {
                        let _ = c.close();
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }

        if !enabled {
            continue;
        }

        if client.is_none() && last_attempt.elapsed() >= RETRY_EVERY {
            last_attempt = Instant::now();
            if let Ok(mut new_client) = DiscordIpcClient::new(CLIENT_ID) {
                if new_client.connect().is_ok() {
                    client = Some(new_client);
                }
            }
        }

        if let (Some(active_client), Some(state)) = (client.as_mut(), last_state.as_ref()) {
            if apply(active_client, state).is_err() {
                // Discord likely closed/restarted -- drop the connection
                // and let the block above reconnect after RETRY_EVERY.
                client = None;
            }
        }
    }
}
