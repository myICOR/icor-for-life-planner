/* ICOR Planner: Obsidian's API as the Planner uses it, and the dialogs it counts so unloading closes them. */

import {
  Plugin, ItemView, PluginSettingTab, Setting, Notice,
  TFile, TFolder, requestUrl, setIcon, normalizePath, Menu, Platform, moment,
  Component, MarkdownRenderer, setTooltip,
  prepareFuzzySearch, Scope,
  Modal as ObsidianModal, FuzzySuggestModal as ObsidianFuzzySuggestModal,
} from 'obsidian';

/* 1.17.1 (final pass): every dialog the Planner opens is counted while it is open, so unloading the Planner (a reload,
 * an update, turning it off) closes it. Up to 1.17.0 a picker stayed on screen after a reload, wired to a plugin that
 * was gone. Obsidian's own Modal and FuzzySuggestModal, with open and close counted; nothing else changes. Two plain
 * subclasses, not a mixin, so the type checker sees the classes they extend. */
/** @type {Set<ObsidianModal>} */
const OPEN_MODALS = new Set();
class Modal extends ObsidianModal {
  open() { OPEN_MODALS.add(this); return super.open(); }
  close() { OPEN_MODALS.delete(this); return super.close(); }
  onClose() { OPEN_MODALS.delete(this); if (super.onClose) return super.onClose(); }
}
/**
 * @template T
 * @extends {ObsidianFuzzySuggestModal<T>}
 */
class FuzzySuggestModal extends ObsidianFuzzySuggestModal {
  open() { OPEN_MODALS.add(this); return super.open(); }
  close() { OPEN_MODALS.delete(this); return super.close(); }
  onClose() { OPEN_MODALS.delete(this); if (super.onClose) return super.onClose(); }
}
function closeOpenModals() {
  for (const m of [...OPEN_MODALS]) { try { m.close(); } catch { /* already gone */ } }
  OPEN_MODALS.clear();
}

export {
  Plugin, ItemView, PluginSettingTab, Setting, Notice, TFile, TFolder, requestUrl, setIcon, normalizePath, Menu,
  Platform, moment, Component, MarkdownRenderer, setTooltip, prepareFuzzySearch, Scope, Modal, FuzzySuggestModal,
  closeOpenModals,
};
