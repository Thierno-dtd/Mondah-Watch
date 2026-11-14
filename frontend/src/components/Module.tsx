import type { ReactNode } from "react";

type Props = {
  title: string;
  id: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function Module({ title, id, aside, children, className }: Props) {
  return (
    <section className={`module ${className ?? ""}`} aria-labelledby={`${id}-h`}>
      <header className="module-head">
        <h2 id={`${id}-h`} className="module-tab">{title}</h2>
        {aside && <div className="module-aside">{aside}</div>}
      </header>
      <div className="module-body">{children}</div>
    </section>
  );
}
