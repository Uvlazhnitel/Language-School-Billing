import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TranslateFn } from "../lib/i18n";
import type { StudentDTO } from "../lib/students";
import { PeriodPicker } from "./PeriodPicker";
import { ControlIcon, type ControlIconName } from "./ControlIcon";
import { SchoolLogo } from "./SchoolLogo";

const navigationIcons: Partial<Record<string, ControlIconName>> = {
  dashboard: "overview",
  students: "students",
  courses: "courses",
  attendance: "attendance",
  invoice: "finance",
};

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
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRegion = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const value = query.trim().toLocaleLowerCase();
  const showResults = searchOpen && Boolean(value);
  const matches = showResults
    ? props.students
        .filter((s) =>
          [s.fullName, s.phone, s.email].some((field) => field?.toLocaleLowerCase().includes(value))
        )
        .slice(0, 8)
    : [];

  useEffect(() => {
    if (!showResults) return;

    function closeOnOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Node && !searchRegion.current?.contains(event.target)) {
        setSearchOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
  }, [showResults]);

  function choose(action: () => void) {
    setSearchOpen(false);
    setQuery("");
    setMenu(false);
    action();
  }
  return (
    <div className="schoolShell">
      <aside className={menu ? "schoolSidebar expanded" : "schoolSidebar"}>
        <div className="brandLine">
          <SchoolLogo className="schoolBrand" />
          <button className="mobileMenu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {t("work.menu")}
          </button>
        </div>
        <nav aria-label={t("work.menu")}>
          {props.tabs.map((tab) => {
            const icon = navigationIcons[tab.id];
            return (
              <button
                type="button"
                key={tab.id}
                aria-current={props.activeTab === tab.id ? "page" : undefined}
                onClick={() => choose(() => props.onTabChange(tab.id))}
              >
                {icon && <ControlIcon name={icon} />}
                {tab.label}
              </button>
            );
          })}
        </nav>
        <div className="sidebarFoot">
          <button
            aria-current={props.activeTab === "settings" ? "page" : undefined}
            onClick={() => choose(props.onSettings)}
          >
            <ControlIcon name="settings" />
            {t("tabs.settings")}
          </button>
          <details
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !event.currentTarget.open) return;
              event.preventDefault();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }}
          >
            <summary>
              <ControlIcon name="profile" />
              {props.account || t("work.account")}
              <ControlIcon name="disclosure" className="controlDisclosureIcon" />
            </summary>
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
            ref={searchRegion}
            onBlur={(e) => {
              // Safari can blur the input without focusing the tapped button before click.
              if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
                setSearchOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                search.current?.focus();
              }
            }}
          >
            <ControlIcon name="search" />
            <input
              type="search"
              ref={search}
              placeholder={t("work.search")}
              aria-label={t("work.search")}
              value={query}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches.length)
                  choose(() => props.onOpenStudent(matches[0]));
              }}
            />
            {showResults && (
              <div className="searchResults">
                {matches.length === 0 && <p>{t("work.searchEmpty")}</p>}
                {matches.map((st) => (
                  <div key={st.id}>
                    <button type="button" onClick={() => choose(() => props.onOpenStudent(st))}>
                      <strong>{st.fullName}</strong>
                      <small>{st.phone || st.email}</small>
                    </button>
                    <button type="button" onClick={() => choose(() => props.onPay(st))}>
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
