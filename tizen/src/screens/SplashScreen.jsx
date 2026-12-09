import React, { useEffect, useState } from 'react';

// Progress bar animated from 0 to target %
function ProgressBar({ progress }) {
  return (
    <div style={{ width: 320, height: 3, background: 'rgba(255,255,255,0.08)', borderRadius: 2, overflow: 'hidden' }}>
      <div style={{
        height: '100%', borderRadius: 2,
        background: 'linear-gradient(90deg, #C81D2C, #e8354a)',
        width: progress + '%',
        transition: 'width 0.4s ease',
      }} />
    </div>
  );
}

export default function SplashScreen({ onReady }) {
  const [progress, setProgress] = useState(0);
  const [label,    setLabel]    = useState('Iniciando…');
  const [visible,  setVisible]  = useState(true);

  useEffect(() => {
    // Minimum display time + progress animation
    const steps = [
      { at: 100,   p: 10, text: 'Conectando…' },
      { at: 1500,  p: 30, text: 'Carregando catálogo…' },
      { at: 4000,  p: 55, text: 'Baixando banners e capas…' },
      { at: 8000,  p: 75, text: 'Quase lá…' },
      { at: 14000, p: 88, text: 'Preparando tudo…' },
      { at: 22000, p: 94, text: 'Só mais um instante…' },
    ];
    const timers = steps.map(s =>
      setTimeout(() => { setProgress(s.p); setLabel(s.text); }, s.at)
    );

    // Tell parent to start fetching — it calls onReady() when done
    // We guarantee at least 2s of splash time via the fade below
    return () => timers.forEach(clearTimeout);
  }, []);

  // onReady is called by parent when data fetch completes.
  // We intercept it here to finish the progress bar, then fade out.
  function finish() {
    setProgress(100);
    setLabel('Pronto!');
    setTimeout(() => {
      setVisible(false);
      setTimeout(onReady, 400); // wait for fade-out
    }, 300);
  }

  // Expose finish via ref trick: parent passes a wrapper that calls finish
  useEffect(() => {
    // Register our finish fn on the global splash object
    window.__splashFinish = finish;
    return () => { delete window.__splashFinish; };
  }, []);

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: '#0F0E11',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      gap: 0,
      opacity: visible ? 1 : 0,
      transform: visible ? 'scale(1)' : 'scale(1.6)',
      transition: 'opacity 0.45s ease, transform 0.45s ease-in',
      pointerEvents: visible ? 'auto' : 'none',
    }}>
      <style>{`
        @keyframes fhLetter { 0% { opacity: 0; transform: translateY(70px) scale(0.6); } 70% { opacity: 1; transform: translateY(-6px) scale(1.05); } 100% { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes fhIcon { 0% { opacity: 0; transform: scale(0.5); } 100% { opacity: 1; transform: scale(1); } }
        @keyframes fhLine { 0% { transform: scaleX(0); opacity: 0; } 100% { transform: scaleX(1); opacity: 1; } }
        @keyframes fhHalo { 0% { opacity: 0; transform: scale(0.6); } 100% { opacity: 0.5; transform: scale(1); } }
      `}</style>
      <div style={{ position: 'absolute', width: 760, height: 760, borderRadius: '50%', background: 'radial-gradient(circle, rgba(200,29,44,0.55), rgba(200,29,44,0) 65%)', animation: 'fhHalo 1.4s ease-out both' }} />
      <img
        src="/icon.png"
        alt="FlixHome"
        style={{
          width: 120, height: 120, borderRadius: 24, objectFit: 'cover',
          marginBottom: 28, position: 'relative',
          animation: 'fhIcon 0.6s cubic-bezier(.2,1.4,.4,1) both',
          boxShadow: '0 0 60px rgba(200,29,44,0.35), 0 8px 40px rgba(0,0,0,0.8)',
        }}
      />
      <div style={{
        fontSize: 72, fontWeight: 900, letterSpacing: 12, position: 'relative',
        color: '#fff', display: 'flex',
        textShadow: '0 0 60px rgba(200,29,44,0.35), 0 4px 30px rgba(0,0,0,0.9)',
        marginBottom: 10,
        fontFamily: "'Outfit', system-ui, -apple-system, sans-serif",
      }}>
        {'FLIXHOME'.split('').map((ch, i) => (
          <span key={i} style={{ display: 'inline-block', color: i < 4 ? '#fff' : '#FF7A85', animation: `fhLetter 0.55s ${0.5 + i * 0.09}s cubic-bezier(.2,1.2,.4,1) both` }}>{ch}</span>
        ))}
      </div>
      <div style={{ width: 520, height: 5, borderRadius: 3, background: '#C81D2C', marginBottom: 22, position: 'relative', animation: 'fhLine 0.5s 1.4s ease-out both' }} />

      {/* Tagline */}
      <div style={{
        fontSize: 14, fontWeight: 400, letterSpacing: 4,
        color: 'rgba(255,255,255,0.25)',
        textTransform: 'uppercase',
        marginBottom: 50,
      }}>
        Sua plataforma de streaming
      </div>

      {/* Progress bar */}
      <ProgressBar progress={progress} />

      {/* Label */}
      <div style={{
        marginTop: 16, fontSize: 13,
        color: 'rgba(255,255,255,0.28)',
        letterSpacing: 1,
        height: 20,
      }}>
        {label}
      </div>
    </div>
  );
}
