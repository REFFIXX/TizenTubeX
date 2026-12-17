export function browsePageKey(hash) {
    const raw = String(hash || '').replace(/^#/, '');
    if (raw === '/' || raw === '' || raw.startsWith('/?')) return 'home';
    if (raw.startsWith('/search')) return 'search';

    const query = raw.split('?')[1] || '';
    const params = new URLSearchParams(query);
    let id = params.get('browse_id') || params.get('browseId') || '';
    if (!id) {
        id = decodeURIComponent(query.split('&')[0]?.split('=')[1] || '');
    }
    if (id === 'FEtopics' || id === 'topics' || raw.includes('FEtopics')) return 'home';
    return id.replace(/^FE/, '').replace(/^topics_/, '');
}
