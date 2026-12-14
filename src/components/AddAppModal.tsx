import React, { useState } from 'react';
import { Check, Plus, Terminal, X } from 'lucide-react';
import { parsePackageListText, TABLET_APP_CATALOG } from '../lib/tabletDetector.ts';

export interface NewAppPayload {
  name: string;
  packageName: string;
  developer: string;
  currentVersion: string;
  apkmirrorSlug: string;
}

interface AddAppModalProps {
  open: boolean;
  existingPackages: Set<string>;
  onClose: () => void;
  onAddApps: (apps: NewAppPayload[]) => Promise<void>;
}

export const AddAppModal: React.FC<AddAppModalProps> = ({
  open,
  existingPackages,
  onClose,
  onAddApps,
}) => {
  const [tab, setTab] = useState<'catalog' | 'manual' | 'adb'>('catalog');
  const [name, setName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [developer, setDeveloper] = useState('');
  const [currentVersion, setCurrentVersion] = useState('1.0.0');
  const [apkmirrorSlug, setApkmirrorSlug] = useState('');
  const [adbInput, setAdbInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanPkg = packageName.trim();
    if (!name.trim() || !/^[a-zA-Z0-9_.\-]+$/.test(cleanPkg) || cleanPkg.length < 3) {
      setErrorMsg('Informe o nome e um pacote válido (ex.: com.spotify.music).');
      return;
    }

    setSubmitting(true);
    try {
      await onAddApps([
        {
          name: name.trim(),
          packageName: cleanPkg,
          developer: developer.trim() || 'Desenvolvedor',
          currentVersion: currentVersion.trim() || '1.0.0',
          apkmirrorSlug: apkmirrorSlug.trim(),
        },
      ]);
      setName('');
      setPackageName('');
      setDeveloper('');
      setCurrentVersion('1.0.0');
      setApkmirrorSlug('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível adicionar o app.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdbImport = async () => {
    setErrorMsg('');
    const parsed = parsePackageListText(adbInput);
    const fresh = parsed.filter((p) => !existingPackages.has(p.packageName.toLowerCase()));
    if (fresh.length === 0) {
      setErrorMsg('Nenhum pacote novo encontrado. Cole a saída de "pm list packages" ou nomes de pacotes.');
      return;
    }

    setSubmitting(true);
    try {
      await onAddApps(fresh);
      setAdbInput('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao importar pacotes.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddCatalogItem = async (item: (typeof TABLET_APP_CATALOG)[number]) => {
    if (existingPackages.has(item.packageName.toLowerCase())) return;
    setSubmitting(true);
    try {
      await onAddApps([
        {
          name: item.name,
          packageName: item.packageName,
          developer: item.developer,
          currentVersion: item.sampleVersion,
          apkmirrorSlug: item.apkmirrorSlug,
        },
      ]);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 backdrop-blur-sm p-0 md:p-6">
      <div className="w-full md:max-w-2xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-2xl overflow-hidden">
        <div className="md:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Adicionar Aplicativos do Tablet
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Escolha do catálogo, cadastre manualmente ou importe a lista de pacotes do Android.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar janela"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setTab('catalog')}
              className={`min-h-[40px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === 'catalog'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Catálogo Tablet
            </button>
            <button
              type="button"
              onClick={() => setTab('adb')}
              className={`min-h-[40px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === 'adb'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Importar Pacotes (ADB)
            </button>
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`min-h-[40px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === 'manual'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Adicionar Manual
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {tab === 'catalog' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {TABLET_APP_CATALOG.map((item) => {
                const added = existingPackages.has(item.packageName.toLowerCase());
                return (
                  <div
                    key={item.packageName}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono">
                        {item.packageName} · {item.category}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={added || submitting}
                      onClick={() => void handleAddCatalogItem(item)}
                      className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        added
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-default'
                          : 'bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 hover:opacity-90'
                      }`}
                    >
                      {added ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Monitorado
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" /> Adicionar
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'adb' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Como extrair os apps do tablet em 1 comando</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  No Termux ou via cabo USB (ADB), execute{' '}
                  <code className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-900 font-mono text-[11px]">
                    adb shell pm list packages -3
                  </code>{' '}
                  e cole o resultado abaixo. O TabMirror reconhece automaticamente os pacotes.
                </p>
              </div>
              <textarea
                value={adbInput}
                onChange={(e) => setAdbInput(e.target.value)}
                rows={7}
                placeholder={'package:com.android.chrome\npackage:org.telegram.messenger\npackage:com.spotify.music'}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="button"
                disabled={submitting || !adbInput.trim()}
                onClick={() => void handleAdbImport()}
                className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-sm font-medium hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Importando...' : 'Importar Pacotes do Tablet'}
              </button>
            </div>
          )}

          {tab === 'manual' && (
            <form onSubmit={(e) => void handleManualSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nome do Aplicativo
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Spotify"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Pacote Android (Package ID)
                  </span>
                  <input
                    type="text"
                    required
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    placeholder="Ex.: com.spotify.music"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Versão Instalada no Tablet
                  </span>
                  <input
                    type="text"
                    value={currentVersion}
                    onChange={(e) => setCurrentVersion(e.target.value)}
                    placeholder="Ex.: 8.9.98"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Desenvolvedor (opcional)
                  </span>
                  <input
                    type="text"
                    value={developer}
                    onChange={(e) => setDeveloper(e.target.value)}
                    placeholder="Ex.: Spotify AB"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Caminho/Slug no APKMirror (opcional)
                </span>
                <input
                  type="text"
                  value={apkmirrorSlug}
                  onChange={(e) => setApkmirrorSlug(e.target.value)}
                  placeholder="Ex.: google-inc/chrome ou URL do APKMirror"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-sm font-medium hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Salvando...' : 'Monitorar Aplicativo'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
