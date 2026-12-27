import { Suspense, lazy, useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSite } from "@/i18n/site";

const SaveEditor = lazy(() => import("./save/SaveEditor"));

// For discovery only: everyone who reads this file finds it. It protects nothing.
const PASSWORD = "MHFU Reunited by Kolyn090";
const OPTIONS = ["game", "editor"] as const;

interface Props {
  /** The IPA that is chosen in the patcher. The Save Editor may read game names from it. */
  ipa: File | null;
  /** The patcher shows a finished IPA instead of its choices. */
  patched: boolean;
  /** Opens the Cheats section of the patcher. */
  onGameCheats: () => void;
}

export function CheatTerritory({ ipa, patched, onGameCheats }: Props) {
  const { language, t } = useSite();
  const [open, setOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const [option, setOption] = useState<(typeof OPTIONS)[number] | null>(null);
  const [editorUsed, setEditorUsed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  useEffect(() => { if (unlocked) title.current?.focus(); }, [unlocked]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text === PASSWORD) setUnlocked(true);
    else { setWrong(true); field.current?.focus(); }
  };

  return (
    <>
      <button
        type="button"
        data-testid="cheat-link"
        className="guild-cheat-link"
        aria-expanded={open}
        aria-controls="cheat-territory"
        onClick={() => setOpen(!open)}
      >
        {t("territory.open")}
      </button>
      {/* Hidden, not removed, so that closing it never discards an opened save. */}
      <div id="cheat-territory" hidden={!open}>
        <Card className="guild-panel">
          <CardContent className="guild-content">
            <h2 ref={title} tabIndex={-1} className="guild-cheat-title">{t("territory.title")}</h2>
            {!unlocked ? (
              <form className="guild-section" onSubmit={submit}>
                <label htmlFor="cheat-password" className="guild-cheat-label">{t("territory.password")}</label>
                <div className="guild-cheat-password">
                  <Input
                    ref={field}
                    id="cheat-password"
                    data-testid="cheat-password"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={text}
                    aria-invalid={wrong}
                    aria-describedby="cheat-hint"
                    onChange={(event) => { setText(event.target.value); setWrong(false); }}
                  />
                  <Button type="submit" variant="outline" className="guild-secondary" data-testid="cheat-enter">{t("territory.enter")}</Button>
                </div>
                {wrong && <p role="alert" className="guild-cheat-wrong">{t("territory.wrong")}</p>}
                <p id="cheat-hint" className="guild-muted">
                  {t("territory.hint")}
                </p>
              </form>
            ) : (
              <>
                <div className="guild-profiles" role="group" aria-label={t("territory.options")}>
                  {OPTIONS.map((name) => (
                    <Button
                      key={name}
                      type="button"
                      variant="outline"
                      className="guild-profile"
                      aria-pressed={option === name}
                      onClick={() => { setOption(name); if (name === "editor") setEditorUsed(true); else onGameCheats(); }}
                    >
                      {t(`territory.${name}`)}
                    </Button>
                  ))}
                </div>
                <p className="guild-muted" hidden={option !== "game"}>
                  {t(patched ? "territory.where.done" : "territory.where")}
                </p>
                <div hidden={option !== "editor"}>
                  <p className="guild-muted">
                    {t("territory.editor.note")}
                  </p>
                  {editorUsed && (
                    <Suspense fallback={<p role="status" className="guild-muted"><Loader2 className="guild-spinner inline size-4" aria-hidden="true" /> {t("territory.loading")}</p>}>
                      <SaveEditor label={t("territory.editor")} language={language} ipa={ipa} />
                    </Suspense>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
