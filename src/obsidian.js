/* ICOR Planner: Obsidian's API as the Planner uses it, and the dialogs it counts so unloading closes them. */

const {
  Plugin, ItemView, PluginSettingTab, Setting, Notice,
  TFile, TFolder, requestUrl, setIcon, normalizePath, Menu, Platform, moment,
  Component, MarkdownRenderer, setTooltip,
  prepareFuzzySearch, Scope,
} = require('obsidian');

/* 1.17.1 (final pass): every dialog the Planner opens is counted while it is open, so unloading the Planner (a reload,
 * an update, turning it off) closes it. Up to 1.17.0 a picker stayed on screen after a reload, wired to a plugin that
 * was gone. Obsidian's own Modal and FuzzySuggestModal, with open and close counted; nothing else changes. */
const OPEN_MODALS = new Set();
const trackedModal = (Base) => class extends Base {
  open() { OPEN_MODALS.add(this); return super.open(); }
  close() { OPEN_MODALS.delete(this); return super.close(); }
  onClose() { OPEN_MODALS.delete(this); if (super.onClose) return super.onClose(); }
};
const Modal = trackedModal(require('obsidian').Modal);
const FuzzySuggestModal = trackedModal(require('obsidian').FuzzySuggestModal);
function closeOpenModals() {
  for (const m of [...OPEN_MODALS]) { try { m.close(); } catch (e) { /* already gone */ } }
  OPEN_MODALS.clear();
}

export {
  Plugin, ItemView, PluginSettingTab, Setting, Notice, TFile, TFolder, requestUrl, setIcon, normalizePath, Menu,
  Platform, moment, Component, MarkdownRenderer, setTooltip, prepareFuzzySearch, Scope, Modal, FuzzySuggestModal,
  closeOpenModals,
};
