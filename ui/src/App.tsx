import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Download, Loader2, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { patchIpa } from "@/lib/engine";
import type { RandomAccess } from "@/lib/engine";
import { ADDITIONS, MANIFEST } from "@/lib/manifest";

type Phase = "idle" | "patching" | "done" | "error";

const PHASES: Record<string, string> = {
  inspect: "Inspecting",
  read: "Reading binary",
  verify: "Verifying",
  steps: "Applying patches",
  plist: "Updating Info.plist",
  write: "Writing IPA",
  done: "Done",
};

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

import { MHNET_PROFILES, prepareMhnet } from "@/lib/mhnet";
import { JAPANESE_PROFILES } from "@/lib/japanese";
import { LANGUAGES, prepareLanguages, type Language } from "@/lib/languages";
import { QUEST_PACKAGE, readQuestPackage } from "@/restored-content/questPackage";
import { CheatTerritory } from "@/cheat-territory/CheatTerritory";
import { CHEATS, CHEAT_PROFILES, type Cheat } from "@/cheat-territory/options";

const PROFILES = MANIFEST.profiles ?? [];
const DEFAULT_PROFILE =
  PROFILES.find((profile) => profile.default) ?? PROFILES[0];

type QuestFile = { name: string; bytes?: Uint8Array; error?: string };

function App() {
  const [file, setFile] = useState<File | null>(null);
  const [enableMhnet, setEnableMhnet] = useState(false);
  const [languages, setLanguages] = useState<Language[]>([]);
  const [cheats, setCheats] = useState<Cheat[]>([]);
  const [cheatsOpened, setCheatsOpened] = useState(0);
  const cheatsRef = useRef<HTMLHeadingElement>(null);
  const [outCheats, setOutCheats] = useState("");
  const [restored, setRestored] = useState(true);
  const [quests, setQuests] = useState<QuestFile | null>(null);
  const [outRestored, setOutRestored] = useState("");
  const questRef = useRef<HTMLInputElement>(null);
  const [profileId, setProfileId] = useState(DEFAULT_PROFILE?.id ?? "");
  const [outProfile, setOutProfile] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [pct, setPct] = useState(0);
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const [outName, setOutName] = useState("");
  const [outSize, setOutSize] = useState(0);
  const [downloadUrl, setDownloadUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef("");

  const clearUrl = useCallback(() => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = "";
    }
  }, []);

  useEffect(() => () => clearUrl(), [clearUrl]);

  const reset = useCallback(() => {
    clearUrl();
    setPhase("idle");
    setPct(0);
    setDetail("");
    setError("");
    setOutName("");
    setOutSize(0);
    setOutProfile("");
    setDownloadUrl("");
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
  }, [clearUrl]);

  const chooseQuests = useCallback(async (chosen: File | undefined) => {
    if (questRef.current) questRef.current.value = "";
    if (!chosen) return;
    setQuests({ name: chosen.name });
    // Another file may have been chosen, or this one removed, while it was read.
    const finish = (result: QuestFile) => setQuests((now) => now && now.name === result.name && !now.bytes ? result : now);
    try {
      finish({ name: chosen.name, bytes: await readQuestPackage(chosen) });
    } catch (err) {
      finish({ name: chosen.name, error: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const cheatLabels = CHEATS.filter(({ id }) => cheats.includes(id)).map(({ label }) => label).join(", ");

  // Only Cheat Territory opens this section. It stays open until the page is reloaded.
  const openCheats = useCallback(() => setCheatsOpened((times) => times + 1), []);
  useEffect(() => {
    if (!cheatsOpened) return;
    cheatsRef.current?.focus({ preventScroll: true });
    cheatsRef.current?.scrollIntoView({ block: "center" });
  }, [cheatsOpened]);

  const runPatch = useCallback(async () => {
    if (!file || phase === "patching") return;
    clearUrl();
    setPhase("patching");
    setPct(0);
    setDetail("Reading IPA…");
    setError("");
    try {
      const source: RandomAccess = {
        size: file.size,
        read: async (offset, length) =>
          new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
        slice: (offset, length) => file.slice(offset, offset + length),
      };
      const parts: BlobPart[] = [];
      const integration = enableMhnet
        ? await prepareMhnet(profileId)
        : languages.length
          ? await prepareLanguages(source, profileId, languages, (done, total) =>
              setDetail(`Preparing languages · ${done}/${total} files`))
          : null;
      const ordinary = {
        manifest: integration?.manifest ?? MANIFEST,
        additions: integration?.additions ?? ADDITIONS,
      };
      const extra = restored ? await import("@/restored-content/restored") : null;
      const questBytes = quests?.bytes ?? null;
      const complete = extra
        ? await extra.prepareRestored(source, ordinary, profileId, languages, questBytes, (done, total) =>
            setDetail(`Preparing Restored Content · ${done}/${total} files`))
        : ordinary;
      const { manifest, additions } = cheats.length
        ? await (await import("@/cheat-territory/cheats")).prepareCheats(complete, profileId, languages, cheats,
            extra?.cheatProgram(profileId, languages, !!questBytes))
        : complete;
      const result = await patchIpa(
        source,
        (part) => {
          parts.push(part as BlobPart);
        },
        manifest,
        {
          profile: profileId || undefined,
          additions,
          onEvent: (event) => {
            setPct(event.pct);
            const label = PHASES[event.phase] ?? event.phase;
            setDetail(event.detail ? `${label} · ${event.detail}` : label);
          },
        },
      );
      const blob = new Blob(parts, { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setDownloadUrl(url);
      setOutName(result.outName);
      setOutSize(result.size);
      setOutProfile(result.profileLabel ?? "");
      setOutCheats(cheatLabels);
      setOutRestored(extra ? `Restored Content: ${questBytes ? "with" : "without"} the collaboration quests` : "");
      setPct(100);
      setDetail("");
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }, [file, phase, clearUrl, profileId, enableMhnet, languages, cheats, cheatLabels, restored, quests]);

  const busy = phase === "patching";

  return (
    <main className="guild-shell">
      <header className="guild-header">
        <h1>MHFU REUNITED</h1>
        <p>Browser Patcher</p>
        <div className="guild-divider" aria-hidden="true"><span /></div>
      </header>

      <Card className="guild-panel">
        <CardContent className="guild-content">
          {phase === "done" ? (
            <div data-testid="done" className="guild-complete">
              <div className="guild-success-mark" aria-hidden="true">
                <Check className="size-6" strokeWidth={2.5} />
              </div>
              <h2>Patch complete</h2>
              <p className="guild-output-name">{outName} · {mb(outSize)}</p>
              {outProfile && <p className="guild-muted">{outProfile}</p>}
              {outRestored && <p className="guild-muted" data-testid="out-restored">{outRestored}</p>}
              {outCheats && <p className="guild-muted">Cheats: {outCheats}</p>}
              <div className="guild-complete-actions">
                <Button asChild className="guild-primary" data-testid="download-button">
                  <a href={downloadUrl} download={outName}>
                    <Download />
                    Download IPA
                  </a>
                </Button>
                <Button className="guild-secondary" variant="ghost" onClick={reset}>
                  Patch another
                </Button>
              </div>
              <p className="guild-muted">
                Install with AltStore, Sideloadly or TrollStore — the IPA gets
                re-signed on install.
              </p>
            </div>
          ) : (
            <>
              <section className="guild-section" aria-labelledby="ipa-label">
                <h2 id="ipa-label">Original IPA</h2>
                <input
                  ref={inputRef}
                  data-testid="file-input"
                  type="file"
                  accept=".ipa,application/octet-stream"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Original IPA"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setError("");
                    if (phase === "error") setPhase("idle");
                  }}
                />
                <div className="guild-file">
                  <Button
                    data-testid="choose-button"
                    variant="outline"
                    className="guild-secondary"
                    onClick={() => inputRef.current?.click()}
                    disabled={busy}
                  >
                    <Upload />
                    Choose IPA
                  </Button>
                  {file ? (
                    <div className="guild-file-details">
                      <div className="guild-file-text" aria-live="polite">
                        <span className="guild-filename" title={file.name}>{file.name}</span>
                        <span className="guild-muted">{mb(file.size)}</span>
                      </div>
                      {!busy && (
                        <button
                          type="button"
                          aria-label="Remove file"
                          className="guild-remove"
                          onClick={reset}
                        >
                          <X className="size-4" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="guild-muted">No file selected</span>
                  )}
                </div>
              </section>

              {PROFILES.length > 0 && (
                <section className="guild-section" aria-labelledby="device-label">
                  <h2 id="device-label">Device model</h2>
                  <div className="guild-profiles">
                    {PROFILES.map((profile) => {
                      const selected = profileId === profile.id;
                      return (
                        <Button
                          key={profile.id}
                          type="button"
                          variant={selected ? "default" : "outline"}
                          aria-pressed={selected}
                          disabled={busy}
                          className="guild-profile"
                          onClick={() => {
                            setProfileId(profile.id);
                            if (!MHNET_PROFILES.includes(profile.id)) setEnableMhnet(false);
                            if (!JAPANESE_PROFILES.includes(profile.id)) setLanguages([]);
                            if (!CHEAT_PROFILES.includes(profile.id)) setCheats([]);
                            setError("");
                          }}
                        >
                          <span>{profile.label}</span>
                          {selected && <Check className="size-4" aria-hidden="true" />}
                        </Button>
                      );
                    })}
                  </div>
                </section>
              )}

              {MHNET_PROFILES.includes(profileId) && <label className="guild-checkbox">
                <input type="checkbox" checked={enableMhnet} disabled={busy || languages.length > 0 || cheats.length > 0 || restored} onChange={e => setEnableMhnet(e.target.checked)} />
                Enable MHnet (local binary package)
              </label>}

              {JAPANESE_PROFILES.includes(profileId) && (
                <section className="guild-section" aria-labelledby="languages-label">
                  <h2 id="languages-label">Additional languages</h2>
                  <p className="guild-muted">
                    Optional. English, French, German, Spanish and Italian are always included.
                  </p>
                  <div>
                    {LANGUAGES.map(({ id, label }) => (
                      <label className="guild-checkbox" key={id}>
                        <input
                          type="checkbox"
                          data-testid={`language-${id}`}
                          checked={languages.includes(id)}
                          disabled={busy || enableMhnet}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setLanguages((old) => on ? [...old, id] : old.filter((l) => l !== id));
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </section>
              )}

              {JAPANESE_PROFILES.includes(profileId) && (
                <section className="guild-section" aria-labelledby="restored-label">
                  <h2 id="restored-label">Restored Content</h2>
                  <label className="guild-checkbox">
                    <input
                      type="checkbox"
                      data-testid="restored-content"
                      checked={restored}
                      disabled={busy || enableMhnet}
                      onChange={(e) => {
                        setRestored(e.target.checked);
                        if (!e.target.checked) setQuests(null);
                      }}
                    />
                    <span>
                      Restore content from the Japanese version
                      <span className="guild-muted guild-cheat-note">
                        Optional. Adds equipment, materials, quest rewards and titles that the international version
                        left out, and the Challenge Quests for offline play.
                      </span>
                    </span>
                  </label>
                  {restored && (
                    <div className="guild-quest-package">
                      <h3 id="quest-package-label">Japanese quest package (optional)</h3>
                      <p className="guild-muted">
                        Adds ten collaboration quests. The file is not included and you do not need it for anything
                        else. Only one version is supported: a ZIP file of {QUEST_PACKAGE.size.toLocaleString("en-US")} bytes.
                      </p>
                      <input
                        ref={questRef}
                        data-testid="quest-input"
                        type="file"
                        accept=".zip,application/zip"
                        className="sr-only"
                        tabIndex={-1}
                        aria-label="Japanese quest package"
                        onChange={(event) => void chooseQuests(event.target.files?.[0])}
                      />
                      <div className="guild-file">
                        <Button
                          variant="outline"
                          className="guild-secondary"
                          aria-describedby="quest-package-label"
                          onClick={() => questRef.current?.click()}
                          disabled={busy}
                        >
                          <Upload />
                          Choose ZIP
                        </Button>
                        {quests ? (
                          <div className="guild-file-details">
                            <div className="guild-file-text" aria-live="polite">
                              <span className="guild-filename" title={quests.name}>{quests.name}</span>
                              <span data-testid="quest-state" className={quests.error ? "guild-refused" : "guild-muted"}>
                                {quests.error ? `${quests.error} Remove it or choose another file.` : quests.bytes ? "Accepted" : "Checking…"}
                              </span>
                            </div>
                            {!busy && (
                              <button type="button" aria-label="Remove quest package" className="guild-remove" onClick={() => setQuests(null)}>
                                <X className="size-4" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="guild-muted">No file selected</span>
                        )}
                      </div>
                      <details className="guild-muted">
                        <summary>SHA-256 of the supported file</summary>
                        <code>{QUEST_PACKAGE.sha256}</code>
                      </details>
                    </div>
                  )}
                  <p className="guild-muted">
                    Thank you to viciousShadow for preserving the Japanese event quests.
                  </p>
                </section>
              )}

              {cheatsOpened > 0 && (
                <section className="guild-section" aria-labelledby="cheats-label">
                  <h2 id="cheats-label" ref={cheatsRef} tabIndex={-1}>Cheats</h2>
                  {CHEAT_PROFILES.includes(profileId) ? (
                    <>
                      <p className="guild-muted">
                        Experimental and optional. Damage Multiplier and Damage Display only take effect during offline
                        gameplay. Enabling these features during online play has no effect. In the game, open Cheats in the
                        START menu of the village or hall to turn them on.
                      </p>
                      <div>
                        {CHEATS.map(({ id, label, note }) => (
                          <label className="guild-checkbox" key={id}>
                            <input
                              type="checkbox"
                              data-testid={`cheat-${id}`}
                              checked={cheats.includes(id)}
                              disabled={busy || enableMhnet}
                              onChange={(e) => {
                                const on = e.target.checked;
                                setCheats((old) => on ? [...old, id] : old.filter((c) => c !== id));
                              }}
                            />
                            <span>{label}<span className="guild-muted guild-cheat-note">{note}</span></span>
                          </label>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p data-testid="cheats-unavailable" className="guild-muted">
                      Available for {PROFILES.filter(({ id }) => CHEAT_PROFILES.includes(id)).map(({ label }) => label).join(" and ")} only.
                    </p>
                  )}
                </section>
              )}

              <Button
                data-testid="patch-button"
                className="guild-primary guild-patch"
                onClick={() => void runPatch()}
                disabled={!file || busy || (restored && !!quests && !quests.bytes) || (PROFILES.length > 0 && !profileId)}
              >
                {busy ? (
                  <>
                    <Loader2 className="guild-spinner" aria-hidden="true" />
                    Patching
                  </>
                ) : (
                  "Patch"
                )}
              </Button>

              {busy && (
                <div data-testid="progress" className="guild-progress">
                  <Progress value={pct} aria-label="Patching progress" />
                  <div className="guild-progress-text" role="status">
                    <span>{detail || "Working…"}</span>
                    <span className="tabular-nums">{Math.round(pct)}%</span>
                  </div>
                </div>
              )}

              {phase === "error" && (
                <div data-testid="error" className="guild-error" role="alert">
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}

          <p className="guild-privacy">
            Everything runs in this browser tab — your files are never uploaded.
            The original files are not modified.
          </p>
        </CardContent>
      </Card>

      <CheatTerritory patched={phase === "done"} onGameCheats={openCheats} />

      <footer className="guild-footer">
        <nav aria-label="Project links">
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Getting-Started" target="_blank" rel="noopener noreferrer">User Guide</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Log-of-Changes" target="_blank" rel="noopener noreferrer">Log of Changes</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Credits-and-Acknowledgements" target="_blank" rel="noopener noreferrer">Credits</a>
        </nav>
        <p>Original game by Capcom. Unofficial patcher based on <a href="https://github.com/Fairuzzzzz/FUPatch" target="_blank" rel="noopener noreferrer">Fairuzzzzz's FUPatch</a>.</p>
      </footer>
      <p className="guild-tagline">The hunt never ended.</p>
    </main>
  );
}

export default App;
