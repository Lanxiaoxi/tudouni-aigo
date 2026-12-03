//! Moving files between this machine and a workspace, from the Dock's Explorer.
//!
//! Two acts:
//!
//!   - **upload** — files dropped from the OS onto a directory of the file tree
//!     are copied *into that directory*. Local workspace: a plain file copy.
//!     Remote workspace: SFTP, one connection for the whole drop.
//!   - **download** — "Download…" on a remote file asks where to save it (the
//!     OS save dialog, opened here) and pulls the bytes there.
//!
//! ## Why the workspace id, and not a root or an SSH target
//!
//! The tree is served by the workspace's host (`workspace_host`), which already
//! knows the root it was started on and, for a remote workspace, how it was
//! reached. The front end names the workspace by its id and a **relative**
//! directory; it never names a root, a host or credentials. That is the same
//! trust rule `attach_files_remote` follows with a child key, keyed by the
//! thing the tree is drawn from instead — so the transfer works with no
//! conversation running, exactly like the tree itself.
//!
//! ## Where a local path for the download comes from
//!
//! The save dialog is opened **here**, not by the page: the destination is the
//! person's choice in an OS dialog, never a string the WebView handed over. A
//! page that could name the destination could write anywhere on this disk.
//!
//! ## Names
//!
//! A taken name is never replaced: `report.pdf` becomes `report-2.pdf`, the
//! rule the composer's attach already uses. The remote create is exclusive
//! (`O_EXCL`), so two drops racing for one name cannot both win it.

use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use ssh2::{OpenFlags, OpenType, Sftp};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::attach::count_suffix;
use crate::remote_files::{self, resolve_remote_path, MAX_DOWNLOAD_BYTES};
use crate::workspace_host::transfer_target_of;

/// The ceiling on one uploaded file: the same as the download's, so both
/// directions of one gesture share one round number.
pub(crate) const MAX_UPLOAD_BYTES: u64 = MAX_DOWNLOAD_BYTES;

const CHUNK: usize = 256 * 1024;

/// One file that landed in the workspace.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UploadedFile {
    /// Workspace-relative, forward slashes — the form the tree uses.
    path: String,
    /// The name it landed under (numbered when the first was taken).
    name: String,
    bytes: u64,
}

/// What became of one path of the drop. Exactly one of `file` / `error` is set.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UploadOutcome {
    local_path: String,
    file: Option<UploadedFile>,
    error: Option<String>,
}

/// The answer to a download. `path` is `None` when the person cancelled the
/// save dialog — not an error, and nothing was transferred.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DownloadAnswer {
    path: Option<String>,
}

/* ============================================================
   Commands
   ============================================================ */

/// Copy local files into `target_dir` (workspace-relative, `""` is the root) of
/// the workspace `workspace_id`, one outcome per path, in order.
#[tauri::command]
pub(crate) async fn workspace_upload(
    app: AppHandle,
    workspace_id: String,
    target_dir: String,
    local_paths: Vec<String>,
) -> Result<Vec<UploadOutcome>, String> {
    tauri::async_runtime::spawn_blocking(move || upload_blocking(&app, &workspace_id, &target_dir, local_paths))
        .await
        .map_err(|error| format!("the upload task failed: {error}"))?
}

/// Ask where to save one remote workspace file, then pull it there.
#[tauri::command]
pub(crate) async fn workspace_download(
    app: AppHandle,
    workspace_id: String,
    path: String,
) -> Result<DownloadAnswer, String> {
    tauri::async_runtime::spawn_blocking(move || download_blocking(&app, &workspace_id, &path))
        .await
        .map_err(|error| format!("the download task failed: {error}"))?
}

/* ============================================================
   Upload
   ============================================================ */

/// A local file that passed the metadata checks.
struct Source {
    path: PathBuf,
    name: String,
}

fn upload_blocking(
    app: &AppHandle,
    workspace_id: &str,
    target_dir: &str,
    local_paths: Vec<String>,
) -> Result<Vec<UploadOutcome>, String> {
    if local_paths.is_empty() {
        return Ok(Vec::new());
    }
    let dir = clean_relative_dir(target_dir)?;
    let target = transfer_target_of(app, workspace_id)?;

    // Metadata refusals first: a drop of folders should cost a sentence, not a
    // handshake.
    let checked: Vec<Result<Source, String>> =
        local_paths.iter().map(|p| check_source(p, MAX_UPLOAD_BYTES)).collect();
    let mut outcomes: Vec<UploadOutcome> = local_paths
        .iter()
        .zip(&checked)
        .map(|(path, entry)| UploadOutcome {
            local_path: path.clone(),
            file: None,
            error: entry.as_ref().err().cloned(),
        })
        .collect();
    if checked.iter().all(|entry| entry.is_err()) {
        return Ok(outcomes);
    }

    match &target.ssh {
        None => {
            // A failure to resolve the directory belongs to every file that
            // was fit to send, so it is said once per file rather than as an
            // `Err` that would hide the per-file refusals already made.
            match local_target_dir(Path::new(&target.root), &dir) {
                Ok(dest) => {
                    for (outcome, entry) in outcomes.iter_mut().zip(&checked) {
                        let Ok(source) = entry else { continue };
                        match copy_local(source, &dest, &dir) {
                            Ok(file) => outcome.file = Some(file),
                            Err(message) => outcome.error = Some(message),
                        }
                    }
                }
                Err(message) => fail_fit(&mut outcomes, &checked, &message),
            }
        }
        Some(ssh) => {
            let channel = (|| -> Result<(ssh2::Session, Sftp), String> {
                let session = crate::ssh_backend::dial_session(ssh)?;
                let sftp = session
                    .sftp()
                    .map_err(|e| format!("could not start an SFTP session: {e}"))?;
                let dir_abs = remote_dir_abs(&target.root, &dir)?;
                let is_dir = sftp
                    .stat(Path::new(&dir_abs))
                    .map(|meta| meta.is_dir())
                    .map_err(|_| format!("{} is not there on the remote host", display_dir(&dir)))?;
                if !is_dir {
                    return Err(format!("{} is not a folder", display_dir(&dir)));
                }
                Ok((session, sftp))
            })();
            match channel {
                Ok((_session, sftp)) => {
                    for (outcome, entry) in outcomes.iter_mut().zip(&checked) {
                        let Ok(source) = entry else { continue };
                        match upload_remote(&sftp, &target.root, &dir, source) {
                            Ok(file) => outcome.file = Some(file),
                            Err(message) => outcome.error = Some(message),
                        }
                    }
                }
                Err(message) => fail_fit(&mut outcomes, &checked, &message),
            }
        }
    }
    Ok(outcomes)
}

fn fail_fit(outcomes: &mut [UploadOutcome], checked: &[Result<Source, String>], message: &str) {
    for (outcome, entry) in outcomes.iter_mut().zip(checked) {
        if entry.is_ok() {
            outcome.error = Some(message.to_string());
        }
    }
}

/// A workspace-relative directory in the tree's form (`/`-separated, `""` for
/// the root), refusing anything that could leave the workspace by its text.
fn clean_relative_dir(raw: &str) -> Result<String, String> {
    let rel = raw.trim().replace('\\', "/");
    let rel = rel.trim_end_matches('/');
    if rel.contains('\0') {
        return Err("the folder name carries a control character and is refused".to_string());
    }
    let bytes = rel.as_bytes();
    let windows_absolute = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    if rel.starts_with('/') || windows_absolute {
        return Err(format!("{raw} is outside the workspace"));
    }
    let mut parts = Vec::new();
    for segment in rel.split('/') {
        match segment {
            "" | "." => continue,
            ".." => return Err(format!("{raw} is outside the workspace")),
            other => parts.push(other),
        }
    }
    Ok(parts.join("/"))
}

fn join_rel(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_string()
    } else {
        format!("{dir}/{name}")
    }
}

fn display_dir(dir: &str) -> String {
    if dir.is_empty() {
        "the workspace root".to_string()
    } else {
        dir.to_string()
    }
}

fn remote_dir_abs(root: &str, dir: &str) -> Result<String, String> {
    if dir.is_empty() {
        let root = root.trim().trim_end_matches('/');
        if root.is_empty() {
            return Err("the remote workspace is not known".to_string());
        }
        return Ok(root.to_string());
    }
    resolve_remote_path(root, dir)
}

/// The checks that need only metadata. Every sentence is written for a person.
fn check_source(local_path: &str, max_bytes: u64) -> Result<Source, String> {
    let source = Path::new(local_path.trim());
    let name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| format!("{} is not a file name", local_path.trim()))?;
    let metadata = fs::metadata(source).map_err(|e| format!("{} could not be read: {e}", source.display()))?;
    if metadata.is_dir() {
        return Err(format!("{} is a folder — only files can be uploaded for now", name));
    }
    if !metadata.is_file() {
        return Err(format!("{} is not a regular file", name));
    }
    if metadata.len() > max_bytes {
        return Err(format!(
            "{} is {} bytes, over the {} byte ceiling for one upload",
            name,
            metadata.len(),
            max_bytes
        ));
    }
    Ok(Source {
        path: source.to_path_buf(),
        name,
    })
}

/// The local destination directory, canonicalized and required to stay under
/// the canonical root — a symlinked folder pointing out of the workspace is
/// refused the way `deliverable_open` refuses one.
fn local_target_dir(root: &Path, dir: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|e| format!("the workspace {} could not be resolved: {e}", root.display()))?;
    let mut joined = root.clone();
    for segment in dir.split('/').filter(|s| !s.is_empty()) {
        joined.push(segment);
    }
    // The text was already cleaned; this catches what only the disk knows.
    if joined.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("{dir} is outside the workspace"));
    }
    let dest = joined
        .canonicalize()
        .map_err(|_| format!("{} is not there any more", display_dir(dir)))?;
    if !dest.starts_with(&root) {
        return Err(format!("{dir} is outside the workspace"));
    }
    if !dest.is_dir() {
        return Err(format!("{} is not a folder", display_dir(dir)));
    }
    Ok(dest)
}

/// Copy one file into `dest` under the first free name. `create_new` is the
/// local twin of the remote `O_EXCL`: the check and the create are one call.
fn copy_local(source: &Source, dest: &Path, dir: &str) -> Result<UploadedFile, String> {
    let mut input = fs::File::open(&source.path).map_err(|e| format!("{} could not be read: {e}", source.name))?;
    let mut counter = 1;
    loop {
        let candidate = if counter == 1 { source.name.clone() } else { count_suffix(&source.name, counter) };
        let path = dest.join(&candidate);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut output) => {
                let copied = copy_limited(&mut input, &mut output, MAX_UPLOAD_BYTES);
                drop(output);
                return match copied {
                    Ok(bytes) => Ok(UploadedFile { path: join_rel(dir, &candidate), name: candidate, bytes }),
                    Err(e) => {
                        let _ = fs::remove_file(&path);
                        Err(format!("{} stopped part way: {e}", source.name))
                    }
                };
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => counter += 1,
            Err(e) => return Err(format!("could not create {candidate}: {e}")),
        }
        if counter > 10_000 {
            return Err(format!("no free name was found for {}", source.name));
        }
    }
}

/// Stream one file onto the open channel under the first free name.
fn upload_remote(sftp: &Sftp, root: &str, dir: &str, source: &Source) -> Result<UploadedFile, String> {
    let mut input = fs::File::open(&source.path).map_err(|e| format!("{} could not be read: {e}", source.name))?;
    let mut counter = 1;
    loop {
        let candidate = if counter == 1 { source.name.clone() } else { count_suffix(&source.name, counter) };
        let relative = join_rel(dir, &candidate);
        let remote_path = resolve_remote_path(root, &relative)?;
        let remote = Path::new(&remote_path);
        if sftp.stat(remote).is_ok() {
            counter += 1;
        } else {
            match sftp.open_mode(remote, OpenFlags::WRITE | OpenFlags::EXCLUSIVE, 0o644, OpenType::File) {
                Ok(mut output) => {
                    let copied = copy_limited(&mut input, &mut output, MAX_UPLOAD_BYTES);
                    drop(output);
                    return match copied {
                        Ok(bytes) => Ok(UploadedFile { path: relative, name: candidate, bytes }),
                        Err(e) => {
                            // A half file in the tree would look like the upload.
                            let _ = sftp.unlink(remote);
                            Err(format!("{} stopped part way: {e}", source.name))
                        }
                    };
                }
                // Lost a race for the name: the next counter.
                Err(_) if sftp.stat(remote).is_ok() => counter += 1,
                Err(e) => return Err(format!("could not create {relative} on the remote host: {e}")),
            }
        }
        if counter > 10_000 {
            return Err(format!("no free name was found for {}", source.name));
        }
    }
}

/// Copy in chunks, refusing past `max` bytes against what actually arrives —
/// a file that grows while it is read must not get past the ceiling.
fn copy_limited<R: Read, W: Write>(input: &mut R, output: &mut W, max: u64) -> std::io::Result<u64> {
    let mut chunk = vec![0u8; CHUNK];
    let mut total: u64 = 0;
    loop {
        let read = input.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > max {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                format!("the file is over the {max} byte ceiling"),
            ));
        }
        output.write_all(&chunk[..read])?;
    }
    output.flush()?;
    Ok(total)
}

/* ============================================================
   Download
   ============================================================ */

fn download_blocking(app: &AppHandle, workspace_id: &str, path: &str) -> Result<DownloadAnswer, String> {
    let target = transfer_target_of(app, workspace_id)?;
    let ssh = target
        .ssh
        .ok_or("this workspace is on this machine; open the file instead of downloading it")?;
    // The boundary before the dialog: a path that fails it should not ask the
    // person anything.
    let relative = path.trim().replace('\\', "/");
    resolve_remote_path(&target.root, &relative)?;
    let name = remote_files::file_name_of(&relative);

    let chosen = app.dialog().file().set_file_name(name).blocking_save_file();
    let Some(chosen) = chosen else {
        return Ok(DownloadAnswer { path: None });
    };
    let dest = chosen
        .into_path()
        .map_err(|e| format!("that save location cannot be used: {e}"))?;

    remote_files::download(&ssh, &target.root, &relative, &dest, MAX_DOWNLOAD_BYTES)?;
    Ok(DownloadAnswer {
        path: Some(dest.to_string_lossy().to_string()),
    })
}

/* ============================================================
   Tests
   ============================================================ */

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tudouni-transfer-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("a temp dir");
        dir
    }

    #[test]
    fn the_root_and_ordinary_folders_are_cleaned_into_the_tree_form() {
        assert_eq!(clean_relative_dir("").unwrap(), "");
        assert_eq!(clean_relative_dir(".").unwrap(), "");
        assert_eq!(clean_relative_dir("src/").unwrap(), "src");
        assert_eq!(clean_relative_dir("src\\lib").unwrap(), "src/lib");
        assert_eq!(clean_relative_dir("./a//b").unwrap(), "a/b");
    }

    #[test]
    fn a_folder_outside_the_workspace_is_refused_by_its_text() {
        for raw in ["..", "a/../..", "/etc", "C:\\Windows", "c:/x"] {
            assert!(clean_relative_dir(raw).is_err(), "{raw} must be refused");
        }
    }

    #[test]
    fn a_folder_is_not_uploaded_and_says_why() {
        let dir = temp_dir("folder");
        let error = check_source(&dir.to_string_lossy(), MAX_UPLOAD_BYTES).err().expect("a folder");
        assert!(error.contains("is a folder"), "{error}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_over_the_ceiling_is_refused_before_it_is_read() {
        let dir = temp_dir("ceiling");
        let file = dir.join("big.bin");
        fs::write(&file, vec![0u8; 16]).unwrap();
        let error = check_source(&file.to_string_lossy(), 8).err().expect("over the ceiling");
        assert!(error.contains("ceiling"), "{error}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_growing_stream_is_stopped_at_the_ceiling() {
        let mut input: &[u8] = &[1u8; 32];
        let mut output = Vec::new();
        assert!(copy_limited(&mut input, &mut output, 16).is_err());
        let mut input: &[u8] = &[1u8; 16];
        let mut output = Vec::new();
        assert_eq!(copy_limited(&mut input, &mut output, 16).unwrap(), 16);
    }

    #[test]
    fn a_local_copy_lands_in_the_folder_and_never_replaces_a_taken_name() {
        let root = temp_dir("local");
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/report.pdf"), b"old").unwrap();
        let outside = temp_dir("local-src");
        let src = outside.join("report.pdf");
        fs::write(&src, b"new").unwrap();

        let source = check_source(&src.to_string_lossy(), MAX_UPLOAD_BYTES).unwrap();
        let dest = local_target_dir(&root, "docs").unwrap();
        let file = copy_local(&source, &dest, "docs").unwrap();

        assert_eq!(file.name, "report-2.pdf");
        assert_eq!(file.path, "docs/report-2.pdf");
        assert_eq!(file.bytes, 3);
        assert_eq!(fs::read(root.join("docs/report.pdf")).unwrap(), b"old");
        assert_eq!(fs::read(root.join("docs/report-2.pdf")).unwrap(), b"new");

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_local_target_that_is_a_file_or_missing_is_refused() {
        let root = temp_dir("local-bad");
        fs::write(root.join("a.txt"), b"x").unwrap();
        assert!(local_target_dir(&root, "a.txt").unwrap_err().contains("not a folder"));
        assert!(local_target_dir(&root, "missing").is_err());
        assert!(local_target_dir(&root, "").is_ok(), "the root itself is a target");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn the_remote_root_is_a_target_and_a_folder_is_joined_under_it() {
        assert_eq!(remote_dir_abs("/srv/app/", "").unwrap(), "/srv/app");
        assert_eq!(remote_dir_abs("/srv/app", "src/lib").unwrap(), "/srv/app/src/lib");
        assert!(remote_dir_abs("", "").is_err());
    }
}
