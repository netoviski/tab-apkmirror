import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, ShieldCheck, Tablet } from 'lucide-react';
import { buildSingleWorkflowFromFiles, buildZipBlobFromFiles } from '../lib/zipBuilder.ts';
import type { AndroidProjectFile, Architecture, TabletProfile } from '../types.ts';

interface NativeApkStudioProps {
  profile: TabletProfile;
  detectedScreen: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSaveProfile: (updated: TabletProfile) => Promise<void>;
}

export const NativeApkStudio: React.FC<NativeApkStudioProps> = ({
  profile,
  detectedScreen,
  darkMode,
  onToggleDarkMode,
  onSaveProfile,
}) => {
  const [files, setFiles] = useState<AndroidProjectFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('app/src/main/AndroidManifest.xml');
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<TabletProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  useEffect(() => {
    let active = true;
    fetch('/api/android-project/files')
      .then((res) => res.json())
      .then((data: { ok?: boolean; files?: AndroidProjectFile[] }) => {
        if (active && data.ok && Array.isArray(data.files)) {
          setFiles(data.files);
          if (data.files[0]) setSelectedPath(data.files[0].path);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const currentFile = files.find((f) => f.path === selectedPath) || files[0];

  const handleCopy = async () => {
    if (!currentFile) return;
    try {
      await navigator.clipboard.writeText(currentFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  };

  const [copiedWorkflow, setCopiedWorkflow] = useState(false);
  const [showWorkflowBox, setShowWorkflowBox] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  const singleWorkflowContent =
    files.length > 0 ? buildSingleWorkflowFromFiles(files) : '';

  const handleCopyWorkflow = async () => {
    let text = singleWorkflowContent;
    if (!text) {
      try {
        const res = await fetch('/api/android-project/single-workflow', {
          credentials: 'same-origin',
        });
        if (res.ok) text = await res.text();
      } catch {
        // Ignore
      }
    }
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      setCopiedWorkflow(true);
      setTimeout(() => setCopiedWorkflow(false), 2200);
    } catch {
      setShowWorkflowBox(true);
    }
  };

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setDownloadError('');
    try {
      let zipBlob: Blob | null = null;

      try {
        const res = await fetch('/api/android-project/download', { credentials: 'same-origin' });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          const header = new Uint8Array(buf.slice(0, 2));
          if (header[0] === 0x50 && header[1] === 0x4b) {
            zipBlob = new Blob([buf], { type: 'application/zip' });
          }
        }
      } catch {
        // Fallback to client-side ZIP generation below
      }

      if (!zipBlob) {
        let projectFiles = files;
        if (projectFiles.length === 0) {
          const res = await fetch('/api/android-project/files', { credentials: 'same-origin' });
          const data = (await res.json()) as { ok?: boolean; files?: AndroidProjectFile[] };
          if (data.ok && Array.isArray(data.files)) {
            projectFiles = data.files;
            setFiles(data.files);
          }
        }
        if (projectFiles.length === 0) {
          throw new Error('Não foi possível obter os arquivos do projeto.');
        }
        zipBlob = buildZipBlobFromFiles(projectFiles);
      }

      const blobUrl = URL.createObjectURL(zipBlob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = 'TabMirror-Android-APK.zip';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Falha ao gerar o arquivo .zip do projeto.',
      );
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveProfile(draft);
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2200);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-400">
              <ShieldCheck className="w-4 h-4" />
              <span>Projeto Nativo Android · Permissão QUERY_ALL_PACKAGES + WorkManager</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Gerar APK Nativo para Ler Todos os Apps do Tablet
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Por segurança do Android, navegadores não podem listar todos os apps instalados. Este
              projeto Kotlin já vem pronto com a permissão{' '}
              <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-xs">
                QUERY_ALL_PACKAGES
              </code>{' '}
              para ler seus aplicativos e buscar atualizações app por app no APKMirror.
            </p>

            <ol className="space-y-2 pt-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-decimal list-inside">
              <li>
                No navegador do tablet, acesse <span className="font-mono">github.com</span>, toque
                em <strong>+ &gt; New repository</strong>, dê o nome{' '}
                <span className="font-mono">tabmirror-apk</span> e toque em{' '}
                <strong>Create repository</strong>.
              </li>
              <li>
                Na tela vazia que abrir, toque no link azul{' '}
                <strong>creating a new file</strong> (não precisa enviar nenhuma pasta nem extrair
                ZIP!).
              </li>
              <li>
                No campo do nome do arquivo, digite exatamente{' '}
                <span className="font-mono">.github/workflows/build-apk.yml</span> (ao digitar a barra{' '}
                <span className="font-mono">/</span>, o GitHub cria as pastas sozinho).
              </li>
              <li>
                Toque no botão <strong>Copiar Arquivo Único (Modo Tablet)</strong> abaixo, cole o
                texto no editor do GitHub e toque em <strong>Commit changes</strong>.
              </li>
              <li>
                Toque na aba <strong>Actions</strong> no topo do repositório, aguarde ~2 minutos e
                baixe o arquivo <strong>TabMirror-APK</strong> direto para instalar no tablet.
              </li>
            </ol>
          </div>

          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleCopyWorkflow()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 px-5 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                {copiedWorkflow ? (
                  <Check className="w-4 h-4 text-emerald-400 dark:text-slate-950" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
                {copiedWorkflow
                  ? 'Arquivo Único Copiado!'
                  : 'Copiar Arquivo Único (Modo Tablet)'}
              </button>

              <button
                type="button"
                onClick={() => setShowWorkflowBox((prev) => !prev)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {showWorkflowBox ? 'Ocultar Texto' : 'Ver Texto para Copiar'}
              </button>

              <button
                type="button"
                disabled={downloadingZip}
                onClick={() => void handleDownloadZip()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                {downloadingZip ? 'Gerando .ZIP...' : 'Baixar .ZIP (PC / Android Studio)'}
              </button>
            </div>
            {showWorkflowBox && singleWorkflowContent && (
              <textarea
                readOnly
                rows={5}
                value={singleWorkflowContent}
                onFocus={(e) => e.target.select()}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-800 dark:text-slate-200"
              />
            )}
            {downloadError && (
              <p className="text-xs text-red-600 dark:text-red-400">{downloadError}</p>
            )}
          </div>
        </div>

        <form
          onSubmit={(e) => void handleProfileSave(e)}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tablet className="w-4 h-4 text-slate-500" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Perfil do Tablet
              </h3>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {darkMode ? 'Tema Claro' : 'Tema Escuro'}
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            Tela detectada: {detectedScreen}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">Modelo do Tablet</span>
              <input
                type="text"
                value={draft.deviceName}
                onChange={(e) => setDraft({ ...draft, deviceName: e.target.value })}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">Versão Android</span>
              <input
                type="text"
                value={draft.androidVersion}
                onChange={(e) => setDraft({ ...draft, androidVersion: e.target.value })}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">Arquitetura (ABI)</span>
              <select
                value={draft.architecture}
                onChange={(e) =>
                  setDraft({ ...draft, architecture: e.target.value as Architecture })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              >
                <option value="arm64-v8a">arm64-v8a</option>
                <option value="armeabi-v7a">armeabi-v7a</option>
                <option value="x86_64">x86_64</option>
                <option value="universal">universal</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Verificação automática
              </span>
              <select
                value={draft.checkIntervalMinutes}
                onChange={(e) =>
                  setDraft({ ...draft, checkIntervalMinutes: Number(e.target.value) })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value={5}>A cada 5 minutos</option>
                <option value={15}>A cada 15 minutos</option>
                <option value={30}>A cada 30 minutos</option>
                <option value={60}>A cada 1 hora</option>
              </select>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 transition-colors"
          >
            {savedFeedback
              ? 'Perfil salvo'
              : saving
                ? 'Salvando...'
                : 'Salvar Configurações do Tablet'}
          </button>
        </form>
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Código-fonte Kotlin & Manifest do APK
            </h3>
          </div>
          {currentFile && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Copiar arquivo'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
            {files.map((file) => {
              const active = file.path === selectedPath;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full text-left px-4 py-3 min-h-[52px] transition-colors ${
                    active
                      ? 'bg-sky-50/70 dark:bg-sky-950/30 text-slate-900 dark:text-white'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <p className="text-xs font-mono font-medium truncate">{file.path}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {file.description}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-8 bg-slate-950 text-slate-100 p-4 overflow-x-auto max-h-[460px]">
            {currentFile ? (
              <pre className="text-xs font-mono leading-relaxed whitespace-pre">
                <code>{currentFile.content}</code>
              </pre>
            ) : (
              <p className="text-xs text-slate-400">Carregando arquivos do projeto Android...</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
