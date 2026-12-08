import Link from 'next/link';
import styles from './page.module.css';

// Página pública (sem login) para o anúncio do Google Ads: tem conteúdo real no próprio domínio e um botão para o WhatsApp.
// Não redireciona sozinha: o Google reprova anúncio cujo destino cai em outro domínio ("Destino não correspondente").
export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'IPTV Flixhome | Canais ao vivo, filmes e séries — teste grátis',
  description: 'IPTV no Flixhome: canais ao vivo, filmes e séries em um só lugar, no celular, na TV e no computador. Peça seu teste grátis pelo WhatsApp.',
  robots: { index: true, follow: true },
  alternates: { canonical: '/iptv/whats' },
};

const NUMBER = String(process.env.FLIXHOME_WHATS_IPTV || '5541995598859').replace(/\D/g, '');
const TEXT = 'Olá! Quero saber sobre o IPTV do FlixHome e pedir o teste grátis.';
const WHATS = `https://wa.me/${NUMBER}?text=${encodeURIComponent(TEXT)}`;

const ITEMS = [
  ['Canais ao vivo', 'Esportes, notícias, filmes, infantis e muito mais, organizados por categoria.'],
  ['Filmes e séries', 'Catálogo junto com o do Flixhome: busca, filtros e continuar de onde parou.'],
  ['Onde você quiser', 'Celular Android, TV (Android TV, Samsung e LG) e computador, com a mesma conta.'],
  ['Teste grátis', 'Experimente antes de assinar. Peça o seu teste pelo WhatsApp.'],
];

export default function IptvWhatsPage() {
  return (
    <main className={styles.main}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}><span style={{ color: '#fff' }}>FLIX</span><span style={{ color: '#FF7A85' }}>HOME</span></Link>
      </header>

      <section className={styles.hero}>
        <h1 className={styles.title}>IPTV no Flixhome</h1>
        <p className={styles.sub}>
          Canais ao vivo, filmes e séries em um só lugar. Peça o seu teste grátis e fale direto com a gente pelo WhatsApp.
        </p>
        <a className={styles.cta} href={WHATS} target="_blank" rel="noopener noreferrer">
          Pedir teste grátis no WhatsApp
        </a>
        <p className={styles.note}>Atendimento humano, sem compromisso.</p>
      </section>

      <section className={styles.grid}>
        {ITEMS.map(([t, d]) => (
          <div key={t} className={styles.card}>
            <h2>{t}</h2>
            <p>{d}</p>
          </div>
        ))}
      </section>

      <section className={styles.steps}>
        <h2>Como funciona</h2>
        <ol>
          <li>Toque no botão e mande a mensagem no WhatsApp.</li>
          <li>Receba o seu acesso de teste.</li>
          <li>Gostou? Escolha o plano e continue assistindo.</li>
        </ol>
      </section>

      <footer className={styles.footer}>
        <Link href="/politica-de-privacidade">Política de privacidade</Link>
        <Link href="/suporte">Suporte</Link>
        <span>© Flixhome</span>
      </footer>
    </main>
  );
}
