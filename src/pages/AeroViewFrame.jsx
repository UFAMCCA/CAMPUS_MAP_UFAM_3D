import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

// Endereço onde o servidor do AeroView (aeroview/server.py) está publicado.
// Defina VITE_AEROVIEW_URL no build (ex.: https://aeroview.seudominio.com). Sem barra final.
const AEROVIEW_URL = (import.meta.env.VITE_AEROVIEW_URL || 'http://127.0.0.1:8079').replace(/\/$/, '');

// Mesma interface do AeroView; cada item da home abre uma aba diferente (?tab=).
const AeroViewFrame = ({ tab, title }) => {
  const [failed, setFailed] = useState(false);
  const src = `${AEROVIEW_URL}/?embed=1&tab=${encodeURIComponent(tab)}`;
  return (
    <div className="h-screen w-screen flex flex-col bg-gray-900">
      <div className="flex items-center gap-3 px-3 py-2 bg-gray-900 text-white text-sm">
        <Link to="/" className="inline-flex items-center gap-1 rounded bg-white/10 px-3 py-1 hover:bg-white/20">
          <ArrowLeft className="h-4 w-4" /> Início
        </Link>
        <span className="font-semibold">{title}</span>
        <a href={src.replace('embed=1&', '')} target="_blank" rel="noreferrer" className="ml-auto underline opacity-80 hover:opacity-100">
          Abrir em tela cheia
        </a>
      </div>
      {failed && (
        <div className="p-6 text-white text-center">
          Não foi possível carregar o AeroView em <code>{AEROVIEW_URL}</code>. Verifique se o servidor está no ar.
        </div>
      )}
      <iframe
        title={title}
        src={src}
        className="flex-1 w-full border-0"
        allow="fullscreen; clipboard-write"
        onError={() => setFailed(true)}
      />
    </div>
  );
};

export default AeroViewFrame;
