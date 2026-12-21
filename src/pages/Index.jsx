import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin, AlertTriangle, Map, Leaf, TreesIcon, Box, ClipboardList } from 'lucide-react';

const Index = () => {
  const options = [
    { title: 'Navegar no Mapa', icon: <MapPin className="h-12 w-12 mb-4" />, path: '/map' },
    { title: 'Informar Ocorrências', icon: <AlertTriangle className="h-12 w-12 mb-4" />, path: '/report-crime' },
    { title: 'Mapas de Rua', icon: <Map className="h-12 w-12 mb-4" />, path: '/street-view' },
    { title: 'TRAILS', icon: <TreesIcon className="h-12 w-12 mb-4" />, path: '/trails' },
    { title: 'Árvores AHPICE', icon: <Leaf className="h-12 w-12 mb-4" />, path: '/trees' },
    { title: 'Navegação 3D', icon: <Box className="h-12 w-12 mb-4" />, path: '/navegacao-3d' },
    { title: 'Solicitações', icon: <ClipboardList className="h-12 w-12 mb-4" />, path: '/solicitacoes' },
  ];

  return (
    <div
      className="min-h-screen bg-fixed bg-cover bg-center py-12 px-4 sm:px-6 lg:px-8 bg-gradient-to-br from-emerald-900 to-slate-800"
      style={{ backgroundImage: 'url(/images/cmufam.png)' }}
    >
      <div className="max-w-7xl mx-auto">
        <h1 className="text-4xl font-bold text-center text-white mb-12 shadow-text">CAMPUS MAP UFAM</h1>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {options.map((option, index) => (
            <Link key={index} to={option.path} className="block">
              <div className="bg-white bg-opacity-80 rounded-lg shadow-md p-6 hover:shadow-lg transition-shadow duration-300 flex flex-col items-center justify-center text-center h-full">
                {option.icon}
                <h2 className="text-xl font-semibold text-gray-900">{option.title}</h2>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Index;
