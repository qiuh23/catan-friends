import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { icon, resourceIllustration, dieFace } from "../icons.js";
import type { Resource } from "./types";
// Closed, static SVG vocabulary; player text is always rendered by React.
export function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span
      className="icon-fragment"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon(name, className) }}
    />
  );
}
export function ResourceArt({ resource }: { resource: Resource }) {
  return (
    <span
      className="art-fragment"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: resourceIllustration(resource) }}
    />
  );
}
export function Die({ value }: { value: number }) {
  return (
    <span
      title={String(value)}
      dangerouslySetInnerHTML={{ __html: dieFace(value) }}
    />
  );
}
export function Button({
  action,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  action?: string;
  children?: ReactNode;
}) {
  return (
    <button type="button" {...props} data-action={action}>
      {children}
    </button>
  );
}
export function LobbyReturnChip({ lobbyURL }: { lobbyURL: string | null; inRoom: boolean }) {
  return (
    <a
      className="lobby-return-button"
      {...(lobbyURL ? { "data-lobby-link": "" } : { "data-home-link": "" })}
      href={lobbyURL || "/"}
      aria-label="返回游戏大厅"
      title="返回游戏大厅"
    >
      <Icon name="back" />
      <span className="lobby-family-mark" aria-hidden="true"><i /><i /><i /><i /></span>
    </a>
  );
}
export function RoomCodeChip({ code, copied }: { code: string; copied: boolean }) {
  return (
    <Button
      className="room-code-chip"
      action="copyRoomCode"
      data-copied={copied ? "" : undefined}
      aria-label="复制房间码"
      title="复制房间码"
    >
      <span>{code}</span>
      <Icon name={copied ? "check" : "copy"} />
    </Button>
  );
}
export function SoundToggle({ enabled }: { enabled: boolean }) {
  const label = enabled ? "静音" : "开启音效";
  return (
    <Button action="toggleSound" aria-label={label} title={label} aria-pressed={!enabled}>
      <Icon name={enabled ? "volume" : "volumeOff"} />
    </Button>
  );
}
export const playerStyle = (color: string) =>
  ({ "--player": color }) as CSSProperties;
export function initial(name: string, domestic: boolean) {
  return domestic
    ? name.slice(0, 1)
    : new Intl.Segmenter("zh", { granularity: "grapheme" })
        .segment(name)
        [Symbol.iterator]()
        .next().value?.segment || "";
}
