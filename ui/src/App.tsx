import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Download, Loader2, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { patchIpa } from "@/lib/engine";
import type { RandomAccess } from "@/lib/engine";
import { ADDITIONS, MANIFEST } from "@/lib/manifest";

type Phase = "idle" | "patching" | "done" | "error";

import { MHNET_PROFILES, prepareMhnet } from "@/lib/mhnet";
import { JAPANESE_PROFILES } from "@/lib/japanese";
import { LANGUAGES, prepareLanguages, type Language } from "@/lib/languages";
import { QUEST_PACKAGE, readQuestPackage } from "@/restored-content/questPackage";
import { CheatTerritory } from "@/cheat-territory/CheatTerritory";
import { CHEATS, CHEAT_PROFILES, type Cheat } from "@/cheat-territory/options";
import { explain } from "@/i18n/errors";
import { progressMessage } from "@/i18n/progress";
import { LanguageMenu, LanguageStatus, useSite } from "@/i18n/site";
import type { Message, TextKey } from "@/i18n/text";

const PROFILES = MANIFEST.profiles ?? [];
const DEFAULT_PROFILE =
  PROFILES.find((profile) => profile.default) ?? PROFILES[0];

type QuestFile = { name: string; bytes?: Uint8Array; error?: TextKey };

function App() {
  const { language, t, number } = useSite();
  const mb = (n: number) => `${number(n / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })} MB`;
  // Kept as choices, not as finished sentences, so that they follow the website language.
  const [file, setFile] = useState<File | null>(null);
  const [enableMhnet, setEnableMhnet] = useState(false);
  const [languages, setLanguages] = useState<Language[]>([]);
  const [cheats, setCheats] = useState<Cheat[]>([]);
  const [cheatsOpened, setCheatsOpened] = useState(0);
  const cheatsRef = useRef<HTMLHeadingElement>(null);
  const [outCheats, setOutCheats] = useState<Cheat[]>([]);
  const [restored, setRestored] = useState(true);
  const [quests, setQuests] = useState<QuestFile | null>(null);
  const [outRestored, setOutRestored] = useState<TextKey | null>(null);
  const questRef = useRef<HTMLInputElement>(null);
  const [profileId, setProfileId] = useState(DEFAULT_PROFILE?.id ?? "");
  const [outProfile, setOutProfile] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [pct, setPct] = useState(0);
  const [detail, setDetail] = useState<Message | null>(null);
  const [error, setError] = useState<ReturnType<typeof explain> | null>(null);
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
    setDetail(null);
    setError(null);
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
      finish({ name: chosen.name, error: err instanceof Error && /quest package/.test(err.message) ? "quests.refused" : "error.read" });
    }
  }, []);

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
    setDetail({ key: "progress.start" });
    setError(null);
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
              setDetail({ key: "progress.languages", values: { done, total } }))
          : null;
      const ordinary = {
        manifest: integration?.manifest ?? MANIFEST,
        additions: integration?.additions ?? ADDITIONS,
      };
      const extra = restored ? await import("@/restored-content/restored") : null;
      const questBytes = quests?.bytes ?? null;
      const complete = extra
        ? await extra.prepareRestored(source, ordinary, profileId, languages, questBytes, (done, total) =>
            setDetail({ key: "progress.restored", values: { done, total } }))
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
            setDetail(progressMessage(event));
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
      setOutCheats(cheats);
      setOutRestored(extra ? (questBytes ? "done.restored.with" : "done.restored.without") : null);
      setPct(100);
      setDetail(null);
      setPhase("done");
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }, [file, phase, clearUrl, profileId, enableMhnet, languages, cheats, restored, quests]);

  const busy = phase === "patching";
  const [creditBefore, creditAfter] = t("page.credit").split("{link}");

  return (
    <main className="guild-shell">
      <header className="guild-header">
        <LanguageMenu />
        <h1>MHFU REUNITED</h1>
        <p>{t("page.subtitle")}</p>
        <div className="guild-divider" aria-hidden="true"><span /></div>
        <LanguageStatus />
      </header>

      <Card className="guild-panel">
        <CardContent className="guild-content">
          {phase === "done" ? (
            <div data-testid="done" className="guild-complete">
              <div className="guild-success-mark" aria-hidden="true">
                <Check className="size-6" strokeWidth={2.5} />
              </div>
              <h2>{t("done.title")}</h2>
              <p className="guild-output-name">{outName} · {mb(outSize)}</p>
              {outProfile && <p className="guild-muted">{outProfile}</p>}
              {outRestored && <p className="guild-muted" data-testid="out-restored">{t(outRestored)}</p>}
              {outCheats.length > 0 && (
                <p className="guild-muted">
                  {t("done.cheats", { list: CHEATS.filter(({ id }) => outCheats.includes(id)).map(({ label }) => t(label)).join(/^(ja|zh)/.test(language) ? "、" : ", ") })}
                </p>
              )}
              <div className="guild-complete-actions">
                <Button asChild className="guild-primary" data-testid="download-button">
                  <a href={downloadUrl} download={outName}>
                    <Download />
                    {t("done.download")}
                  </a>
                </Button>
                <Button className="guild-secondary" variant="ghost" onClick={reset}>
                  {t("done.again")}
                </Button>
              </div>
              <p className="guild-muted">
                {t("done.install")}
              </p>
            </div>
          ) : (
            <>
              <section className="guild-section" aria-labelledby="ipa-label">
                <h2 id="ipa-label">{t("ipa.title")}</h2>
                <input
                  ref={inputRef}
                  data-testid="file-input"
                  type="file"
                  accept=".ipa,application/octet-stream"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label={t("ipa.title")}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setError(null);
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
                    {t("ipa.choose")}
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
                          aria-label={t("ipa.remove")}
                          className="guild-remove"
                          onClick={reset}
                        >
                          <X className="size-4" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="guild-muted">{t("file.none")}</span>
                  )}
                </div>
              </section>

              {PROFILES.length > 0 && (
                <section className="guild-section" aria-labelledby="device-label">
                  <h2 id="device-label">{t("device.title")}</h2>
                  <p className="guild-muted">UI improvements have been physically tested on iPhone 12 and iPad Air M2. iPhone 13/14, iPad Air 4/5/11-inch (M3), iPad 10th generation and iPad A16 are provisionally supported; device-specific interactive testing is pending. Minor positioning, scaling or touch-alignment issues may occur.</p>
                  <p className="guild-muted">For notched iPhones, landscape with the notch on the left is recommended. Some auxiliary buttons may be partially or fully obscured with the notch on the right.</p>
                  <p className="guild-muted">Please report UI issues with your device model and screenshots.</p>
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
                            setError(null);
                          }}
                        >
                          <span>{profile.id === "ipad-air-m2" ? "iPad Air M2 / Air 4/5 / Air M3 / iPad 10 / A16" : profile.label}</span>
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
                  <h2 id="languages-label">{t("languages.title")}</h2>
                  <p className="guild-muted">
                    {t("languages.note")}
                  </p>
                  <div>
                    {LANGUAGES.map(({ id }) => (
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
                        {t(`languages.${id}`)}
                      </label>
                    ))}
                  </div>
                </section>
              )}

              {JAPANESE_PROFILES.includes(profileId) && (
                <section className="guild-section" aria-labelledby="restored-label">
                  <h2 id="restored-label">{t("restored.title")}</h2>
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
                      {t("restored.option")}
                      <span className="guild-muted guild-cheat-note">
                        {t("restored.note")}
                      </span>
                    </span>
                  </label>
                  {restored && (
                    <div className="guild-quest-package">
                      <h3 id="quest-package-label">{t("quests.title")}</h3>
                      <p className="guild-muted">
                        {t("quests.note", { size: QUEST_PACKAGE.size })}
                      </p>
                      <input
                        ref={questRef}
                        data-testid="quest-input"
                        type="file"
                        accept=".zip,application/zip"
                        className="sr-only"
                        tabIndex={-1}
                        aria-label={t("quests.field")}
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
                          {t("quests.choose")}
                        </Button>
                        {quests ? (
                          <div className="guild-file-details">
                            <div className="guild-file-text" aria-live="polite">
                              <span className="guild-filename" title={quests.name}>{quests.name}</span>
                              <span data-testid="quest-state" className={quests.error ? "guild-refused" : "guild-muted"}>
                                {t(quests.error ?? (quests.bytes ? "quests.accepted" : "quests.checking"))}
                              </span>
                            </div>
                            {!busy && (
                              <button type="button" aria-label={t("quests.remove")} className="guild-remove" onClick={() => setQuests(null)}>
                                <X className="size-4" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="guild-muted">{t("file.none")}</span>
                        )}
                      </div>
                      <details className="guild-muted">
                        <summary>{t("quests.sha")}</summary>
                        <code>{QUEST_PACKAGE.sha256}</code>
                      </details>
                    </div>
                  )}
                  <p className="guild-muted">
                    {t("quests.thanks")}
                  </p>
                </section>
              )}

              {cheatsOpened > 0 && (
                <section className="guild-section" aria-labelledby="cheats-label">
                  <h2 id="cheats-label" ref={cheatsRef} tabIndex={-1}>{t("cheats.title")}</h2>
                  {CHEAT_PROFILES.includes(profileId) ? (
                    <>
                      <p className="guild-muted">
                        {t("cheats.note")}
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
                            <span>{t(label)}<span className="guild-muted guild-cheat-note">{t(note)}</span></span>
                          </label>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p data-testid="cheats-unavailable" className="guild-muted">
                      {t("cheats.unavailable", { devices: new Intl.ListFormat(language).format(PROFILES.filter(({ id }) => CHEAT_PROFILES.includes(id)).map(({ label }) => label)) })}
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
                    {t("patch.busy")}
                  </>
                ) : (
                  t("patch.start")
                )}
              </Button>

              {busy && (
                <div data-testid="progress" className="guild-progress">
                  <Progress value={pct} aria-label={t("patch.progress")} />
                  <div className="guild-progress-text" role="status">
                    <span>{detail ? t(detail.key, detail.values) : t("progress.working")}</span>
                    <span className="tabular-nums">{Math.round(pct)}%</span>
                  </div>
                </div>
              )}

              {phase === "error" && error && (
                <div data-testid="error" className="guild-error" role="alert">
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {t(error.message.key, error.message.values)}
                    <span className="guild-error-detail">{t("error.details")}<code lang="en">{error.detail}</code></span>
                  </span>
                </div>
              )}
            </>
          )}

          <p className="guild-privacy">
            {t("page.privacy")}
          </p>
        </CardContent>
      </Card>

      <CheatTerritory ipa={file} patched={phase === "done"} onGameCheats={openCheats} />

      <footer className="guild-footer">
        <nav aria-label={t("page.links")}>
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Getting-Started" target="_blank" rel="noopener noreferrer">{t("page.link.guide")}</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Log-of-Changes" target="_blank" rel="noopener noreferrer">{t("page.link.log")}</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="https://github.com/Kolyn090/MHFU-Reunited/wiki/Credits-and-Acknowledgements" target="_blank" rel="noopener noreferrer">{t("page.link.credits")}</a>
        </nav>
        <p>
          {creditBefore}<a href="https://github.com/Fairuzzzzz/FUPatch" target="_blank" rel="noopener noreferrer">Fairuzzzzz's FUPatch</a>{creditAfter}
        </p>
      </footer>
      <p className="guild-tagline">{t("page.tagline")}</p>
    </main>
  );
}

export default App;
