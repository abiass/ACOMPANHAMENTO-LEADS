import React, { useEffect, useState } from 'react';

function QrCodeWhatsapp() {
  const [qr, setQr] = useState(null);

  useEffect(() => {
    fetch('http://localhost:3001/api/whatsapp/qr')
      .then(res => res.json())
      .then(data => setQr(data.qr));
  }, []);

  return (
    <div>
      <h2>Escaneie o QR Code para conectar ao WhatsApp</h2>
      {qr ? (
        <img src={qr} alt="QR Code WhatsApp" style={{ width: 300, height: 300 }} />
      ) : (
        <p>Carregando QR Code...</p>
      )}
    </div>
  );
}

export default QrCodeWhatsapp;