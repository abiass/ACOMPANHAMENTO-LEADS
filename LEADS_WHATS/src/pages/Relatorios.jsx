
import React, { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

function Relatorios() {
  // Bloqueia acesso se não for admin
  let tipoUsuario = '';
  try {
    const token = localStorage.getItem('token');
    if (token) {
      const payload = JSON.parse(atob(token.split('.')[1]));
      tipoUsuario = payload.tipo_usuario || payload.role || '';
    }
  } catch {}
  if (tipoUsuario !== 'admin') {
    return <div className="flex items-center justify-center min-h-screen"><div className="text-xl text-red-600 font-bold">Acesso restrito para administradores</div></div>;
  }
  const [dataInicio, setDataInicio] = useState("");
  const [dataFim, setDataFim] = useState("");
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [periodo, setPeriodo] = useState('day');
  const [volumeData, setVolumeData] = useState([]);

  // Função para exportar CSV
  const exportarCSV = () => {
    if (!leads.length) return;
    const header = ['CNPJ', 'Nome', 'Telefone', 'Data/Hora'];
    const rows = leads.map(lead => [
      lead.cnpj,
      lead.nome,
      lead.telefone,
      lead.datahora ? new Date(lead.datahora).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
    ]);
    const csvContent = [header, ...rows].map(e => e.map(v => `"${(v||'').toString().replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `relatorio-leads-${dataInicio || 'inicio'}-a-${dataFim || 'fim'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const buscarLeads = async (e) => {
    e.preventDefault();
    setLoading(true);
    setLeads([]);
    try {
      const res = await fetch(`http://localhost:3001/api/leads/relatorio?dataInicio=${dataInicio}&dataFim=${dataFim}`);
      const data = await res.json();
      setLeads(data.leads || []);
      // buscar também volume para o período selecionado
      fetchVolume(periodo, dataInicio, dataFim);
    } catch (err) {
      alert("Erro ao buscar relatório");
    }
    setLoading(false);
  };

  const fetchVolume = async (period = 'day', start, end) => {
    if (!start || !end) return setVolumeData([]);
    try {
      const res = await fetch(`http://localhost:3001/api/leads/volume?period=${period}&start=${start}&end=${end}`);
      const json = await res.json();
      if (json.data) {
        setVolumeData(json.data);
      } else setVolumeData([]);
    } catch (err) {
      console.error('Erro ao buscar volume', err);
      setVolumeData([]);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-start p-8">
      <div className="w-full max-w-4xl bg-white/90 rounded-2xl shadow-2xl border border-blue-100 p-8">
        <h1 className="text-3xl font-extrabold text-blue-700 mb-6 text-center">Relatório de Leads</h1>
        <form className="flex gap-4 mb-8 items-end flex-wrap justify-center" onSubmit={buscarLeads}>
          <div>
            <label className="block text-sm font-semibold mb-1 text-gray-700">De:</label>
            <input
              type="date"
              value={dataInicio}
              onChange={e => setDataInicio(e.target.value)}
              className="border border-blue-200 rounded-lg px-4 py-2 bg-blue-50 h-[40px]"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1 text-gray-700">Até:</label>
            <input
              type="date"
              value={dataFim}
              onChange={e => setDataFim(e.target.value)}
              className="border border-blue-200 rounded-lg px-4 py-2 bg-blue-50 h-[40px]"
              required
            />
          </div>
          <button type="submit" className="bg-gradient-to-r from-green-500 to-blue-600 text-white px-6 h-[40px] rounded-lg font-bold shadow hover:from-green-600 hover:to-blue-700 transition min-w-[90px]">Buscar</button>
        </form>
        <div className="mb-6">
          <div className="flex items-center gap-3 mb-3 justify-center">
            <button className={`px-3 py-1 rounded-lg font-semibold transition ${periodo==='day'?'bg-green-600 text-white':'bg-white border border-blue-200 text-blue-700'}`} onClick={() => { setPeriodo('day'); fetchVolume('day', dataInicio, dataFim); }}>Dia</button>
            <button className={`px-3 py-1 rounded-lg font-semibold transition ${periodo==='week'?'bg-green-600 text-white':'bg-white border border-blue-200 text-blue-700'}`} onClick={() => { setPeriodo('week'); fetchVolume('week', dataInicio, dataFim); }}>Semana</button>
            <button className={`px-3 py-1 rounded-lg font-semibold transition ${periodo==='month'?'bg-green-600 text-white':'bg-white border border-blue-200 text-blue-700'}`} onClick={() => { setPeriodo('month'); fetchVolume('month', dataInicio, dataFim); }}>Mês</button>
          </div>
          {/* gráfico simples de barras */}
          <div className="w-full bg-white p-4 rounded-xl shadow-lg border border-blue-100">
            {volumeData.length === 0 ? (
              <p className="text-sm text-gray-500">Nenhum dado de volume para o período selecionado.</p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={volumeData} margin={{ top: 20, right: 30, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(value) => [`${value} leads`, 'Leads']} />
                  <Bar dataKey="count" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
        {loading ? (
          <div className="text-center text-blue-700 font-semibold animate-pulse">Carregando...</div>
        ) : (
          <>
            <div className="flex justify-end mb-2">
              <button
                className="bg-gradient-to-r from-green-500 to-blue-600 text-white px-4 h-[34px] rounded-lg font-bold shadow hover:from-green-600 hover:to-blue-700 transition disabled:opacity-50 flex items-center gap-2"
                onClick={exportarCSV}
                disabled={!leads.length}
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4" /></svg>
                Exportar CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-blue-100 text-left rounded-xl overflow-hidden shadow-lg border border-blue-100">
                <thead className="bg-blue-50">
                  <tr>
                    <th className="px-6 py-3 font-bold text-xs tracking-wider text-blue-700">CNPJ</th>
                    <th className="px-6 py-3 font-bold text-xs tracking-wider text-blue-700">Nome</th>
                    <th className="px-6 py-3 font-bold text-xs tracking-wider text-blue-700">Telefone</th>
                    <th className="px-6 py-3 font-bold text-xs tracking-wider text-blue-700">Data/Hora</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-blue-50">
                  {leads.map(lead => (
                    <tr key={lead.id} className="hover:bg-blue-50 transition-colors">
                      <td className="px-6 py-3 whitespace-nowrap text-xs md:text-sm text-gray-900 font-semibold">{lead.cnpj}</td>
                      <td className="px-6 py-3 whitespace-nowrap text-xs md:text-sm text-gray-900">{lead.nome}</td>
                      <td className="px-6 py-3 whitespace-nowrap text-xs md:text-sm text-gray-900">{lead.telefone}</td>
                      <td className="px-6 py-3 whitespace-nowrap text-xs md:text-sm text-gray-900">{lead.datahora ? new Date(lead.datahora).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default Relatorios;
