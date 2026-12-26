import { Suspense, lazy, useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const SaveEditor = lazy(() => import("./save/SaveEditor"));

// For discovery only: everyone who reads this file finds it. It protects nothing.
const PASSWORD = "MHFU Reunited by Kolyn090";
const OPTIONS = ["Game Cheats", "Save Editor"] as const;

interface Props {
  /** The patcher shows a finished IPA instead of its choices. */
  patched: boolean;
  /** Opens the Cheats section of the patcher. */
  onGameCheats: () => void;
}

export function CheatTerritory({ patched, onGameCheats }: Props) {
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
        Do you want to patch the game with Cheats?
      </button>
      {/* Hidden, not removed, so that closing it never discards an opened save. */}
      <div id="cheat-territory" hidden={!open}>
        <Card className="guild-panel">
          <CardContent className="guild-content">
            <h2 ref={title} tabIndex={-1} className="guild-cheat-title">Cheat Territory</h2>
            {!unlocked ? (
              <form className="guild-section" onSubmit={submit}>
                <label htmlFor="cheat-password" className="guild-cheat-label">Password</label>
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
                  <Button type="submit" variant="outline" className="guild-secondary" data-testid="cheat-enter">Enter</Button>
                </div>
                {wrong && <p role="alert" className="guild-cheat-wrong">That is not the password. Capital letters and spaces matter.</p>}
                <p id="cheat-hint" className="guild-muted">
                  Need the password? Look around the MHFU Reunited Wiki. Curious hunters will find it.
                </p>
              </form>
            ) : (
              <>
                <div className="guild-profiles" role="group" aria-label="Cheat Territory options">
                  {OPTIONS.map((name) => (
                    <Button
                      key={name}
                      type="button"
                      variant="outline"
                      className="guild-profile"
                      aria-pressed={option === name}
                      onClick={() => { setOption(name); if (name === "Save Editor") setEditorUsed(true); else onGameCheats(); }}
                    >
                      {name}
                    </Button>
                  ))}
                </div>
                <p className="guild-muted" hidden={option !== "Game Cheats"}>
                  {patched
                    ? "Press Patch another above. The Cheats section is then below the languages."
                    : "The patcher above now has a Cheats section, below the languages."}
                </p>
                <div hidden={option !== "Save Editor"}>
                  <p className="guild-muted">
                    Experimental. The Wiki explains how to back up and replace your save.
                  </p>
                  {editorUsed && (
                    <Suspense fallback={<p role="status" className="guild-muted"><Loader2 className="guild-spinner inline size-4" aria-hidden="true" /> Loading</p>}>
                      <SaveEditor />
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
