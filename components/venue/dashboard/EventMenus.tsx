"use client";

import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { MenuDetailModal } from "./MenuDetailModal";
import { Modal } from "./Modal";
import { PackageBuilder } from "./PackageBuilder";
import { CUSTOM_MENU_LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import type { EventDetail } from "@/lib/venue/events";
import { countOf, wordFor } from "@/lib/plural";
import { fetchMenuUsage } from "@/lib/venue/menu-usage-client";
import { fetchCustomMenuEnabled, saveCustomMenuViaApi } from "@/lib/venue/custom-menu-client";
import { listMenuItems, type MenuItem, type MenuTemplate } from "@/lib/venue/menus";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The event's menus: which packages are on it, the custom-menu builder, the
 * menu viewer and the guests' usage warning. A hook plus three pieces of
 * markup, because the host calls the hook at a fixed place among its own
 * effects (the plan check is requested on mount, in order with the other mount
 * requests), the save needs `diffMenus`, and the builder and the viewer render
 * at the end of the window, not inside the form.
 */
export function useEventMenus({
  event,
  venueId,
  menuTemplates,
  readOnly,
  onChanged,
}: {
  event: EventDetail;
  /** For loading the venue's dishes when building the event's custom menu. */
  venueId: string;
  menuTemplates: (MenuTemplate & { items: MenuItem[] })[];
  readOnly: boolean;
  onChanged: () => void;
}) {
  const { managerName, token: managerToken } = useManagerElevation();
  const venueReadOnly = useReadOnly();
  const canEdit = Boolean(managerName) && !venueReadOnly;
  const locked = readOnly || !canEdit;

  // Multi-menu: every menu on the event toggles, standard packages and the
  // event's own custom menu alike (taking the custom menu off deletes it).
  const [menuIds, setMenuIds] = useState<string[]>(event.menus.map((m) => m.id));
  // What this window saw when it opened: the save sends only the difference
  // from it, so a menu another tab added meanwhile is never dropped.
  const [seenMenuIds] = useState<string[]>(() => event.menus.map((m) => m.id));
  // A custom menu saved in this window before the refreshed event arrives:
  // kept selected so saving the form right away does not drop it.
  const [savedCustomMenu, setSavedCustomMenu] = useState<{ id: string; name: string; itemIds: string[] } | null>(null);
  const eventCustomMenu = event.menus.find((m) => m.isCustom) ?? null;
  const customMenu =
    savedCustomMenu && savedCustomMenu.id !== eventCustomMenu?.id
      ? { id: savedCustomMenu.id, name: savedCustomMenu.name, itemIds: savedCustomMenu.itemIds }
      : eventCustomMenu
        ? { id: eventCustomMenu.id, name: eventCustomMenu.name, itemIds: eventCustomMenu.items.map((i) => i.id) }
        : null;
  const extraMenus = [
    ...event.menus.filter((m) => !menuTemplates.some((t) => t.id === m.id)),
    ...(savedCustomMenu && !event.menus.some((m) => m.id === savedCustomMenu.id)
      ? [{ id: savedCustomMenu.id, name: savedCustomMenu.name, isCustom: true, items: [] }]
      : []),
  ];
  const menuName = (id: string) => menuTemplates.find((t) => t.id === id)?.name ?? extraMenus.find((m) => m.id === id)?.name;
  const [menuUsage, setMenuUsage] = useState<Record<string, number> | null>(null);
  const usageRequested = useRef(false);
  const [viewingMenuId, setViewingMenuId] = useState<string | null>(null);
  // Whether the event may have its own menu; null until known (manager only).
  // A package without it starts from "no", so the button never shows and goes away again.
  const menuNotInPackage = useFeatureLocked("custom_menu");
  const [customMenuEnabled, setCustomMenuEnabled] = useState<boolean | null>(menuNotInPackage ? false : null);
  // The dish pool for the custom-menu builder; null while it is closed.
  const [customMenuDishes, setCustomMenuDishes] = useState<MenuItem[] | null>(null);
  const [customMenuError, setCustomMenuError] = useState<string | null>(null);
  const removedMenuIds = event.menus.map((m) => m.id).filter((id) => !menuIds.includes(id));

  /** Menus added to / removed from the selection, relative to what the window saw
   * (a custom menu saved in this window counts as already present). */
  function diffMenus() {
    const seen = new Set(seenMenuIds);
    if (savedCustomMenu) seen.add(savedCustomMenu.id);
    const now = new Set(menuIds);
    return {
      added_menu_ids: [...now].filter((id) => !seen.has(id)),
      removed_menu_ids: [...seen].filter((id) => !now.has(id)),
    };
  }

  function toggleMenu(id: string) {
    const removing = menuIds.includes(id);
    setMenuIds(removing ? menuIds.filter((x) => x !== id) : [...menuIds, id]);
    if (removing && !usageRequested.current) {
      usageRequested.current = true;
      fetchMenuUsage(event.id, managerToken)
        .then(setMenuUsage)
        // No count available: the save itself is still safe, only the hint is lost.
        .catch(() => { usageRequested.current = false; });
    }
  }

  useEffect(() => {
    if (!canEdit || readOnly) return;
    let active = true;
    fetchCustomMenuEnabled(event.id, managerToken).then((enabled) => {
      if (active) setCustomMenuEnabled(enabled);
    });
    return () => {
      active = false;
    };
  }, [event.id, managerToken, canEdit, readOnly]);

  async function openCustomMenuBuilder() {
    setCustomMenuError(null);
    try {
      setCustomMenuDishes(await listMenuItems(venueId));
    } catch (err) {
      setCustomMenuError(errorMessage(err, "Не успеа вчитувањето на јадењата. Обидете се повторно."));
    }
  }

  /** Saves the builder's menu and keeps it selected until the refreshed event arrives. */
  async function saveCustomMenu({ name, itemIds }: { name: string; itemIds: string[] }) {
    const saved = await saveCustomMenuViaApi(event.id, { name, itemIds }, managerToken);
    setSavedCustomMenu({ id: saved.id, name, itemIds });
    setMenuIds((ids) => (ids.includes(saved.id) ? ids : [...ids, saved.id]));
  }

  return {
    event, venueId, menuTemplates, readOnly, onChanged, canEdit, locked,
    menuIds, extraMenus, customMenu, customMenuEnabled, customMenuDishes, customMenuError, removedMenuIds, menuUsage, viewingMenuId,
    menuName, diffMenus, toggleMenu, openCustomMenuBuilder, saveCustomMenu, setViewingMenuId, setCustomMenuDishes,
  };
}

export type EventMenus = ReturnType<typeof useEventMenus>;

/** The "Мени" field inside the event form's fieldset. */
export function EventMenusField({ menus }: { menus: EventMenus }) {
  const {
    event, menuTemplates, canEdit, locked, readOnly, menuIds, extraMenus, customMenu, customMenuEnabled, customMenuError,
    removedMenuIds, menuUsage, menuName, toggleMenu, openCustomMenuBuilder, setViewingMenuId,
  } = menus;
  return (
  <div className="ev-field ev-field-wide ev-menus">
    <div className="ev-menus-head">
      <span className="lab-s" id="edit-menus-label">Мени</span>
      {menuIds.length > 0 ? (
        <span className="ev-hint">{menuIds.length === 1 ? "1 избрано" : `${menuIds.length} избрани`}</span>
      ) : null}
    </div>
    <div role="group" aria-labelledby="edit-menus-label" className="ev-menu-chips">
      {[...menuTemplates.map((t) => ({ id: t.id, name: t.name, isCustom: false })), ...extraMenus].map((menu) => {
        const on = menuIds.includes(menu.id);
        return (
          <div key={menu.id} className={on ? "ev-menu-chip is-on" : "ev-menu-chip"}>
            <button
              type="button"
              className="ev-menu-toggle"
              aria-pressed={on}
              disabled={locked}
              onClick={() => toggleMenu(menu.id)}
            >
              <span className="ev-menu-box">
                <Icon name="tick" size="sm" />
              </span>
              {menu.isCustom ? <Icon name="sparkles" size="sm" className="ev-menu-custom" /> : null}
              {menu.name}
            </button>
            {on ? (
              <button
                type="button"
                className="ev-menu-view"
                title="Погледни мени"
                onClick={() => setViewingMenuId(menu.id)}
              >
                <Icon name="eye" size="sm" />
                <span className="sr-only">Погледни мени: {menu.name}</span>
              </button>
            ) : null}
          </div>
        );
      })}
      {canEdit && !readOnly && customMenuEnabled !== false ? (
        <button type="button" className="ev-menu-add" onClick={openCustomMenuBuilder}>
          {customMenu ? "Уреди сопствено мени" : "+ Сопствено мени"}
        </button>
      ) : null}
    </div>
    {menuTemplates.length === 0 && extraMenus.length === 0 ? (
      <p className="ev-hint">Без мени</p>
    ) : null}
    {canEdit && !readOnly && customMenuEnabled === false ? <p className="ev-hint">{CUSTOM_MENU_LOCKED_MESSAGE}</p> : null}
    {customMenuError ? (
      <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{customMenuError}</p>
    ) : null}
    {removedMenuIds
      .filter((id) => (menuUsage?.[id] ?? 0) > 0)
      .map((id) => (
        <p key={id} role="status" className="ev-warn" style={{ margin: "6px 0 0" }}>
          {menuName(id) ?? "Мени"}: {countOf(menuUsage?.[id] ?? 0, "гостин", "гости")} {wordFor(menuUsage?.[id] ?? 0, "го избрал", "го избрале")} ова мени - нивниот избор ќе се избрише
        </p>
      ))}
    {/* 0181: going from one menu to two, nobody's choice is guessed — the couple is told who has to choose. */}
    {event.menus.length === 1 && menuIds.length >= 2 ? (
      <p role="status" className="ev-warn" style={{ margin: "6px 0 0" }}>
        Гостите што веќе потврдиле ќе треба да изберат мени - парот ќе биде известен.
      </p>
    ) : null}
  </div>
  );
}

/** The custom-menu builder, a modal while the dish pool is loaded. */
export function EventCustomMenuBuilder({ menus }: { menus: EventMenus }) {
  const { venueId, customMenu, customMenuDishes, saveCustomMenu, setCustomMenuDishes, onChanged } = menus;
  return customMenuDishes ? (
    <Modal title="Сопствено мени" onClose={() => setCustomMenuDishes(null)} wide hideHeader>
      <PackageBuilder
        venueId={venueId}
        template={{ id: customMenu?.id ?? "", venue_id: venueId, name: customMenu?.name ?? "Сопствено мени", description: null }}
        initialItemIds={customMenu?.itemIds ?? []}
        items={customMenuDishes}
        allowDelete={false}
        onSave={saveCustomMenu}
        onClose={() => setCustomMenuDishes(null)}
        onChanged={onChanged}
      />
    </Modal>
  ) : null;
}

/** The menu viewer, a modal while a menu is being looked at. */
export function EventMenuViewer({ menus }: { menus: EventMenus }) {
  const { event, menuTemplates, viewingMenuId, menuName, setViewingMenuId } = menus;
  return viewingMenuId ? (
    <MenuDetailModal
      title={menuName(viewingMenuId) ?? "Мени"}
      items={menuTemplates.find((t) => t.id === viewingMenuId)?.items ?? event.menus.find((m) => m.id === viewingMenuId)?.items ?? []}
      onClose={() => setViewingMenuId(null)}
    />
  ) : null;
}
