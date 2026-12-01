import CatalogScreen from '../../components/CatalogScreen';

export default function FilmesScreen() {
  return <CatalogScreen kind="movies" title="Filmes" searchHint="Buscar filme" emptyText="Nenhum filme encontrado." />;
}
