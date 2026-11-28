import { useState, useRef, type ReactNode } from "react";
import type { TranslateFn } from "../lib/i18n";
import type { StudentDTO } from "../lib/students";
import { PeriodPicker } from "./PeriodPicker";

export type AppTab = { id: string; label: string };
type ShellProps = {
  tabs: AppTab[];
  activeTab: string;
  title: string;
  hideTitle: boolean;
  students: StudentDTO[];
  onOpenStudent: (student: StudentDTO) => void;
  onPay: (student: StudentDTO) => void;
  onTabChange: (tab: string) => void;
  onSettings: () => void;
  onLogout?: () => void;
  account?: string;
  onRelease?: () => void;
  month: number;
  year: number;
  months: string[];
  onPeriod: (year: number, month: number) => void;
  showPeriod: boolean;
  t: TranslateFn;
  children: ReactNode;
};

export function AppShell(props: ShellProps) {
  const { t } = props;
  const [menu, setMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const value = query.trim().toLocaleLowerCase();
  const matches = value
    ? props.students
        .filter((s) =>
          [s.fullName, s.phone, s.email].some((field) => field?.toLocaleLowerCase().includes(value))
        )
        .slice(0, 8)
    : [];
  function choose(action: () => void) {
    setQuery("");
    setMenu(false);
    action();
  }
  return (
    <div className="schoolShell">
      <aside className={menu ? "schoolSidebar expanded" : "schoolSidebar"}>
        <div className="brandLine">
          <span className="schoolBrand">LangSchool</span>
          <button className="mobileMenu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {t("work.menu")}
          </button>
        </div>
        <nav aria-label={t("work.menu")}>
          {props.tabs.map((tab) => (
            <button
              key={tab.id}
              aria-current={props.activeTab === tab.id ? "page" : undefined}
              onClick={() => choose(() => props.onTabChange(tab.id))}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="sidebarFoot">
          <button
            aria-current={props.activeTab === "settings" ? "page" : undefined}
            onClick={() => choose(props.onSettings)}
          >
            {t("tabs.settings")}
          </button>
          <details>
            <summary>{props.account || t("work.account")}</summary>
            {props.onRelease && (
              <button aria-haspopup="dialog" onClick={props.onRelease}>
                {t("releaseNotice.label")}
              </button>
            )}
            <button onClick={() => choose(props.onSettings)}>{t("settings.locale")}</button>
            {props.onLogout && <button onClick={props.onLogout}>{t("auth.logout")}</button>}
          </details>
        </div>
      </aside>
      <main className="schoolMain">
        <header className="schoolTopbar">
          <div
            className="globalSearch"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                search.current?.focus();
              }
            }}
          >
            <svg
              aria-hidden="true"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <circle cx="10" cy="10" r="6.5" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              ref={search}
              placeholder={t("work.search")}
              aria-label={t("work.search")}
              value={query}
              onFocus={() => setFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches.length)
                  choose(() => props.onOpenStudent(matches[0]));
              }}
            />
            {focused && value && (
              <div className="searchResults">
                {matches.length === 0 && <p>{t("work.searchEmpty")}</p>}
                {matches.map((st) => (
                  <div key={st.id}>
                    <button onClick={() => choose(() => props.onOpenStudent(st))}>
                      <strong>{st.fullName}</strong>
                      <small>{st.phone || st.email}</small>
                    </button>
                    <button onClick={() => choose(() => props.onPay(st))}>
                      {t("button.takePayment")}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </header>
        <div className="schoolBody">
          {!props.hideTitle && (
            <div className="pageHeading">
              <h1>{props.title}</h1>
              {props.showPeriod && (
                <PeriodPicker
                  year={props.year}
                  month={props.month}
                  months={props.months}
                  onChange={props.onPeriod}
                  t={t}
                />
              )}
            </div>
          )}
          {props.children}
        </div>
      </main>
    </div>
  );
}
