import React, { useEffect, useRef, useState } from 'react';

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
  const videoEnded = useRef(false);
  const pendingFinish = useRef(false);
  const vref = useRef(null);

  function onVideoEnd() {
    videoEnded.current = true;
    if (pendingFinish.current) { pendingFinish.current = false; finish(); }
  }

  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    const p = v.play();
    if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(onVideoEnd); });
    const guard = setTimeout(onVideoEnd, 6500); // se o vídeo não rodar, segue sem ele
    return () => clearTimeout(guard);
  }, []);

  function finish() {
    if (!videoEnded.current) { pendingFinish.current = true; return; }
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
      <video
        ref={vref}
        src="intro.mp4"
        autoPlay
        playsInline
        onEnded={onVideoEnd}
        onError={onVideoEnd}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }}
      />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 70, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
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
    </div>
  );
}
