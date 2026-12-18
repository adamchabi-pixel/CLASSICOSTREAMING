// @ts-nocheck

import express from "express";
import compression from "compression";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { importedMoviesData } from "./src/data/imported_movies";
import { allMoviesData } from "./src/data/all_movies";
import { heroMoviesData } from "./src/data/hero_movies";


function isAnimeOrAdult(m) {
  if (m.adult) return true;
  if (m.original_language === 'ja' || m.original_language === 'ko' || m.original_language === 'zh') return true;
  if (m.origin_country && (m.origin_country.includes('JP') || m.origin_country.includes('KR') || m.origin_country.includes('CN'))) return true;
  
  const title = (m.title || m.name || m.original_title || m.original_name || '').toLowerCase();
  const mId = String(m.id || '');
  if (
    title.includes('game of thrones') ||
    title.includes('house of the dragon') ||
    title.includes('wolf of wall street') ||
    title.includes('american psycho') ||
    title.includes('pamela anderson') ||
    mId === '1399' || mId === '1399-tv' || mId === '94997' || mId === '94997-tv' ||
    mId === '296206'
  ) {
    return true;
  }

  if (title.includes('naruto') || title.includes('boruto') || title.includes('dragon ball') || title.includes('one piece') || title.includes('bleach') || title.includes('attack on titan')) return true;

  if (m.genre_ids && m.genre_ids.includes(16)) {
    if (m.origin_country && m.origin_country.includes('JP')) return true;
    if (m.original_language === 'ja') return true;
  }
  return false;
}

const app = express();
app.use(compression());
const PORT = 3000;
app.use(express.json());

const TMDB_ACCESS_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJhNDZhYjQxYTI5MmZhY2FkZmQ3ZTg1ZjBmZjIxMzEwOSIsIm5iZiI6MTc4NDQxNDMwOS4zNTIsInN1YiI6IjZhNWMwMDY1MjNhOTJiOWM2MTc3OTc2NiIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.5km-ffvJ5u3te9Wz4cv9rIl6QSthypDbCJsBVs9GxVs";



app.get("/api/discover", async (req, res) => {
  try {
    const { type, page, activePlatform, activeGenre, activeLanguage, activeYear } = req.query; console.log("DISCOVER:", req.query);
    let url = `https://api.tmdb.org/3/trending/${type || 'movie'}/day?language=en-US&page=${page || 1}`;
    if (type === "tv") url += "&without_genres=16";
    
    if (activePlatform || activeGenre || activeLanguage || activeYear) {
       url = `https://api.tmdb.org/3/discover/${type || 'movie'}?language=en-US&page=${page || 1}&watch_region=US`;
       
       if (activeGenre === 'top_rated') {
           url += `&sort_by=vote_average.desc&vote_count.gte=300`;
       } else {
           url += `&sort_by=popularity.desc`;
       }
       
       if (activePlatform) url += `&with_watch_providers=${activePlatform}`;
       if (activeGenre && activeGenre !== 'top_rated') url += `&with_genres=${activeGenre}`;
       if (activeLanguage) url += `&with_original_language=${activeLanguage}`;
       if (type === "tv") url += `&without_genres=16`;
       if (activeYear) {
           const dateField = type === "tv" ? "first_air_date" : "primary_release_date";
           if (activeYear === '2010') {
               url += `&${dateField}.gte=2010-01-01&${dateField}.lte=2019-12-31`;
           } else if (activeYear === '2000') {
               url += `&${dateField}.gte=2000-01-01&${dateField}.lte=2009-12-31`;
           } else {
               url += `&${dateField}.gte=${activeYear}-01-01&${dateField}.lte=${activeYear}-12-31`;
           }
       }
    }
    
    const response = await fetch(url, {
      headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
    });
    
    if (!response.ok) throw new Error("TMDB fetch failed");
    
    const data = await response.json();
    if (data && data.results) {
        data.results = data.results.filter((r: any) => !isAnimeOrAdult(r));
    }
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

const TMDB_GENRES_MAP: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  9648: "Mystery",
  10749: "Romance",
  878: "Sci-Fi",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
  10759: "Action & Adventure",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics"
};

const trendingCache: Record<string, { timestamp: number; data: any[] }> = {};

app.get("/api/trending", async (req, res) => {
  try {
    const type = (req.query.type as string) || "movie";
    const cacheKey = `trending_${type}`;
    const now = Date.now();

    // 15-minute server cache
    if (trendingCache[cacheKey] && (now - trendingCache[cacheKey].timestamp < 15 * 60 * 1000) && trendingCache[cacheKey].data.length > 0) {
      return res.json({ success: true, results: trendingCache[cacheKey].data, cached: true });
    }

    const pages = [1, 2];
    const fetchPage = async (page: number) => {
      const url = `https://api.tmdb.org/3/trending/${type}/day?language=en-US&page=${page}`;
      const response = await fetch(url, {
        headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
      });
      if (!response.ok) return [];
      const data = await response.json();
      return data.results || [];
    };

    const resultsByPage = await Promise.all(pages.map(fetchPage));
    const combinedResults = resultsByPage.flat();
    const validResults = combinedResults.filter((m: any) => !isAnimeOrAdult(m) && (m.poster_path || m.backdrop_path));
    
    // Deduplicate by ID
    const seenIds = new Set<number>();
    const deduplicatedResults = validResults.filter((m: any) => {
      if (seenIds.has(m.id)) return false;
      seenIds.add(m.id);
      return true;
    });

    const enrichedResults = deduplicatedResults.slice(0, 50).map((m: any) => {
      const title = m.title || m.name || m.original_title || m.original_name;
      const isTv = (m.media_type === "tv" || type === "tv");
      const genres = (m.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean);
      return {
        id: isTv ? `${m.id}-tv` : String(m.id),
        tmdbId: String(m.id),
        isTv,
        title,
        originalTitle: m.original_title || m.original_name,
        description: m.overview || "",
        posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
        backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null,
        year: parseInt((m.release_date || m.first_air_date || "0").split("-")[0]) || 0,
        releaseDate: m.release_date || m.first_air_date,
        voteAverage: m.vote_average,
        rating: m.vote_average ? m.vote_average.toFixed(1) : "?",
        director: "Unknown",
        cast: [],
        genre: genres.length > 0 ? genres : ["Trending"],
        isIframeEmbed: true,
        iframeSrc: ""
      };
    });
    
    if (enrichedResults.length > 0) {
      trendingCache[cacheKey] = { timestamp: now, data: enrichedResults };
    }

    res.json({ success: true, results: enrichedResults });
  } catch (error) {
    console.error("TMDB Trending API Error:", error);
    const type = (req.query.type as string) || "movie";
    const cacheKey = `trending_${type}`;
    if (trendingCache[cacheKey]?.data?.length > 0) {
      return res.json({ success: true, results: trendingCache[cacheKey].data, stale: true });
    }
    res.status(500).json({ success: false, error: "TMDB trending failed" });
  }
});

let heroCache: { timestamp: number; data: any[] } | null = null;
const PINNED_HERO_IDS = ["1003596", "1170608"]; // #1 Avengers: Doomsday, #2 Dune: Part Three

async function fetchHeroMovieDetails(tmdbId: string, fallbackHero?: any) {
  try {
    const res = await fetch(
      `https://api.themoviedb.org/3/movie/${tmdbId}?append_to_response=credits,images,external_ids&include_image_language=en,null`,
      { headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" } }
    );
    if (!res.ok) return fallbackHero || null;
    const d = await res.json();
    if (!d || !d.id || !d.backdrop_path) return fallbackHero || null;

    const logos = (d.images?.logos || []).filter((l: any) => l.file_path).sort((a: any, b: any) => (b.vote_average || 0) - (a.vote_average || 0));
    const enLogo = logos.find((l: any) => l.iso_639_1 === "en") || logos[0];
    const logoUrl = enLogo?.file_path ? `https://image.tmdb.org/t/p/w500${enLogo.file_path}` : (fallbackHero?.logoUrl || "");
    const director = (d.credits?.crew || []).find((c: any) => c.job === "Director")?.name || fallbackHero?.director || "Unknown";
    const cast = (d.credits?.cast || []).slice(0, 6).map((c: any) => c.name);
    const voteAvg = typeof d.vote_average === "number" ? Number(d.vote_average.toFixed(1)) : (fallbackHero?.voteAverage || 0);

    return {
      hasLogo: Boolean(logoUrl),
      logoUrl,
      id: String(d.id),
      tmdbId: String(d.id),
      imdbId: d.external_ids?.imdb_id || d.imdb_id || fallbackHero?.imdbId || "",
      title: d.title || d.original_title || fallbackHero?.title,
      originalTitle: d.original_title || d.title || fallbackHero?.originalTitle,
      description: d.overview || fallbackHero?.description || "",
      posterUrl: d.poster_path ? `https://image.tmdb.org/t/p/w500${d.poster_path}` : (fallbackHero?.posterUrl || ""),
      backdropUrl: `https://image.tmdb.org/t/p/original${d.backdrop_path}`,
      year: d.release_date ? parseInt(d.release_date.split("-")[0], 10) : (fallbackHero?.year || new Date().getFullYear()),
      releaseDate: d.release_date || fallbackHero?.releaseDate || "",
      duration: d.runtime ? `${d.runtime} min` : (fallbackHero?.duration || ""),
      voteAverage: voteAvg,
      rating: voteAvg > 0 ? voteAvg.toFixed(1) : (fallbackHero?.rating || "N/A"),
      popularity: typeof d.popularity === "number" ? d.popularity : (fallbackHero?.popularity || 0),
      language: d.original_language || fallbackHero?.language || "en",
      isTv: false,
      status: d.status || fallbackHero?.status || "Released",
      genre: (d.genres || []).map((g: any) => g.name),
      director,
      cast: cast.length > 0 ? cast : (fallbackHero?.cast || []),
      tagline: d.tagline || fallbackHero?.tagline || "",
      isIframeEmbed: true,
      iframeSrc: ""
    };
  } catch {
    return fallbackHero || null;
  }
}

app.get("/api/hero", async (_req, res) => {
  try {
    const now = Date.now();
    if (heroCache && (now - heroCache.timestamp < 15 * 60 * 1000) && heroCache.data.length > 0) {
      return res.json({ success: true, heroes: heroCache.data, cached: true });
    }

    const staticHeroes = heroMoviesData?.heroes || [];
    const staticByTmdbId = new Map(staticHeroes.map((h: any) => [String(h.tmdbId || h.id), h]));

    const fetchTmdbList = async (url: string) => {
      const response = await fetch(url, {
        headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
      });
      if (!response.ok) return [];
      const json = await response.json();
      return json.results || [];
    };

    const [pop1, pop2, trend1] = await Promise.all([
      fetchTmdbList("https://api.themoviedb.org/3/movie/popular?language=en-US&page=1"),
      fetchTmdbList("https://api.themoviedb.org/3/movie/popular?language=en-US&page=2"),
      fetchTmdbList("https://api.themoviedb.org/3/trending/movie/day?language=en-US&page=1")
    ]);

    const seen = new Set<string>(PINNED_HERO_IDS);
    const dynamicCandidates = [...pop1, ...pop2, ...trend1]
      .filter((m: any) => {
        if (!m || !m.id) return false;
        const idStr = String(m.id);
        if (seen.has(idStr)) return false;
        if (isAnimeOrAdult(m)) return false;
        if (!m.backdrop_path || !m.poster_path) return false;
        const titleLower = (m.title || m.original_title || "").toLowerCase();
        if (titleLower.includes("world premiere") || titleLower.includes("making of")) return false;
        // Keep well-known, broadly rated titles ("les plus connu")
        const votes = m.vote_count || 0;
        const avg = m.vote_average || 0;
        const isMainstreamLang = m.original_language === "en";
        if (votes < 80 || avg < 5.5) return false;
        if (!isMainstreamLang && votes < 150) return false;
        seen.add(idStr);
        return true;
      })
      .sort((a: any, b: any) => (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 6);

    const targetIds = [...PINNED_HERO_IDS, ...dynamicCandidates.map((m: any) => String(m.id))];
    const enriched = (
      await Promise.all(targetIds.map((id) => fetchHeroMovieDetails(id, staticByTmdbId.get(id))))
    ).filter(Boolean);

    // Ensure pinned #1 (1003596) and #2 (1170608) stay first, remaining sorted by popularity desc
    const pinnedFirst = enriched.filter((m: any) => PINNED_HERO_IDS.includes(String(m.tmdbId || m.id)));
    pinnedFirst.sort((a: any, b: any) => PINNED_HERO_IDS.indexOf(String(a.tmdbId || a.id)) - PINNED_HERO_IDS.indexOf(String(b.tmdbId || b.id)));
    const restSorted = enriched
      .filter((m: any) => !PINNED_HERO_IDS.includes(String(m.tmdbId || m.id)))
      .sort((a: any, b: any) => (b.popularity || 0) - (a.popularity || 0));

    const finalHeroes = [...pinnedFirst, ...restSorted];

    if (finalHeroes.length >= 2) {
      heroCache = { timestamp: now, data: finalHeroes };
      return res.json({ success: true, heroes: finalHeroes });
    }

    return res.json({ success: true, heroes: staticHeroes, fallback: true });
  } catch (error) {
    console.error("TMDB Hero API Error:", error);
    if (heroCache?.data?.length) {
      return res.json({ success: true, heroes: heroCache.data, stale: true });
    }
    return res.json({ success: true, heroes: heroMoviesData?.heroes || [], fallback: true });
  }
});


app.get("/api/search", async (req, res) => {
  try {
    const { query } = req.query;
    if (!query) return res.json({ success: true, results: [] });
    
    
    const searchUrl1 = `https://api.tmdb.org/3/search/multi?query=${encodeURIComponent(query)}&language=en-US&page=1`;
    const searchRes1 = await fetch(searchUrl1, { headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" } });
    if (!searchRes1.ok) throw new Error("TMDB search failed");
    const searchData1 = await searchRes1.json();
    const combinedResults = [...(searchData1.results || [])];
    const validResults = combinedResults.filter((m: any) => (m.media_type === "movie" || m.media_type === "tv") && !isAnimeOrAdult(m));

    
    const lowerQuery = (query as string).toLowerCase().trim();
    validResults.sort((a: any, b: any) => {
      const aTitle = (a.name || a.title || "").toLowerCase();
      const bTitle = (b.name || b.title || "").toLowerCase();
      const aExact = aTitle === lowerQuery;
      const bExact = bTitle === lowerQuery;
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;
      return (b.popularity || 0) - (a.popularity || 0);
    });
    
    const topResults = validResults.slice(0, 40);
    
    const enrichedResults = topResults.map((m: any) => {
      const isTv = m.media_type === "tv";
      const title = isTv ? m.name : m.title;
      const originalTitle = isTv ? m.original_name : m.original_title;
      const releaseDate = isTv ? m.first_air_date : m.release_date;
      
      return {
        id: String(m.id) + (isTv ? "-tv" : ""),
        tmdbId: String(m.id),
        isTv,
        title,
        originalTitle,
        description: m.overview,
        posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : "",
        backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/w780${m.backdrop_path}` : "",
        year: releaseDate ? parseInt(releaseDate.substring(0, 4)) : new Date().getFullYear(),
        voteAverage: m.vote_average,
        director: "Unknown",
        cast: [],
        genre: [],
        isIframeEmbed: true,
        iframeSrc: isTv ? "" : `https://111movies.net/movie/${m.id}`
      };
    });
    
    res.json({ success: true, results: enrichedResults });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/movie/:id", async (req, res) => {
  try {
    const { id } = req.params;
    let isTv = id.endsWith('-tv') || req.query.type === 'tv' || req.query.isTv === 'true';
    let hasExplicitType = id.endsWith('-tv') || req.query.type === 'tv' || req.query.isTv === 'true' || req.query.type === 'movie' || req.query.isTv === 'false';
    let actualId = id.replace(/(-tv)+$/g, '');

    const allLocalCatalogs = [
      ...importedMoviesData,
      ...allMoviesData,
      ...(heroMoviesData?.heroes || []),
    ];

    // Look up exact match in local catalogs (never match `${id}-tv` when `id` is an untyped movie id)
    const exactMatch = allLocalCatalogs.find((m: any) => {
      if (!m) return false;
      const mIsTv = Boolean(m.isTv || String(m.id || "").endsWith("-tv"));
      if (hasExplicitType && mIsTv !== isTv) return false;
      return String(m.id) === id || String(m.id) === actualId;
    });

    if (exactMatch) {
      if (exactMatch.isTv !== undefined) {
        isTv = Boolean(exactMatch.isTv);
        hasExplicitType = true;
      } else if (!isTv) {
        hasExplicitType = true;
      }
      const resolvedTmdb = exactMatch.tmdbId || exactMatch.providerIds?.Tmdb;
      if (resolvedTmdb) {
        actualId = String(resolvedTmdb).replace(/(-tv)+$/g, "");
      }
    }

    // If actualId is still not numeric, only search TMDB if it's a readable title slug (never pass raw Jellyfin hex hashes to TMDB!)
    if (!/^\d+$/.test(actualId)) {
      if (/^[a-f0-9]{20,}$/i.test(actualId)) {
        return res.status(404).json({ success: false, error: "Title not found" });
      }
      try {
        const cleanQuery = actualId.replace(/[-_]/g, " ").trim();
        const searchUrl = `https://api.tmdb.org/3/search/multi?query=${encodeURIComponent(cleanQuery)}&language=en-US&page=1`;
        const searchRes = await fetch(searchUrl, {
          headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
        });
        if (searchRes.ok) {
          const searchData = await searchRes.json();
          const match = (searchData.results || []).find((r: any) => (r.media_type === "tv" || r.media_type === "movie") && !isAnimeOrAdult(r)) || searchData.results?.[0];
          if (match) {
            actualId = String(match.id);
            if (match.media_type === "tv") isTv = true;
            else if (match.media_type === "movie") isTv = false;
            hasExplicitType = true;
          }
        }
      } catch (err) {
        console.error("TMDB slug search fallback error:", err);
      }
    }

    if (!/^\d+$/.test(actualId)) {
      return res.status(404).json({ success: false, error: "Invalid TMDB ID" });
    }

    let url = isTv 
      ? `https://api.tmdb.org/3/tv/${actualId}?append_to_response=credits,videos,similar,images&include_image_language=en,null&language=en-US`
      : `https://api.tmdb.org/3/movie/${actualId}?append_to_response=credits,videos,similar,images&include_image_language=en,null&language=en-US`;
      
    let response = await fetch(url, {
      headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
    });
    
    // Automatic fallback only when type was not explicitly known
    if (!response.ok && !isTv && !hasExplicitType) {
      const tvUrl = `https://api.tmdb.org/3/tv/${actualId}?append_to_response=credits,videos,similar,images&include_image_language=en,null&language=en-US`;
      const tvRes = await fetch(tvUrl, {
        headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
      });
      if (tvRes.ok) {
        response = tvRes;
        isTv = true;
      }
    }
    if (!response.ok && isTv && !hasExplicitType) {
      const movieUrl = `https://api.tmdb.org/3/movie/${actualId}?append_to_response=credits,videos,similar,images&include_image_language=en,null&language=en-US`;
      const movieRes = await fetch(movieUrl, {
        headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
      });
      if (movieRes.ok) {
        response = movieRes;
        isTv = false;
      }
    }
    
    if (!response.ok) {
      if (response.status === 404) {
        return res.status(404).json({ success: false, error: "Title not found" });
      }
      throw new Error(`TMDB fetch failed (${response.status})`);
    }
    
    const m = await response.json();
    let director = "Unknown";
    if (isTv) {
      director = m.created_by?.[0]?.name || m.credits?.crew?.find((c: any) => c.job === "Director" || c.job === "Executive Producer")?.name || "Unknown";
    } else {
      director = m.credits?.crew?.find((c: any) => c.job === "Director")?.name || "Unknown";
    }
    const cast = m.credits?.cast?.slice(0, 6).map((c: any) => c.name) || [];
    const releaseDate = isTv ? m.first_air_date : m.release_date;
    const logos = (m.images?.logos || []).filter((l: any) => l.file_path && l.file_path.endsWith('.png'));
    const bestLogo = logos.find((l: any) => l.iso_639_1 === 'en') || logos[0];
    const logoUrl = bestLogo ? `https://image.tmdb.org/t/p/w500${bestLogo.file_path}` : "";
    
    let seasons = [];
    if (isTv && m.seasons) {
      seasons = m.seasons.filter((s: any) => s.season_number > 0).map((s: any) => ({
        season_number: s.season_number,
        name: s.name,
        episode_count: s.episode_count,
        air_date: s.air_date,
        poster_path: s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : "",
        episodes: []
      }));
    }
    
    const videos = m.videos?.results || [];
    const trailer = videos.find((v: any) => v.site === 'YouTube' && v.type === 'Trailer') || videos.find((v: any) => v.site === 'YouTube');
    const trailerUrl = trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : undefined;

    const movieData = {
      id: isTv ? (id.endsWith('-tv') ? id : `${id}-tv`) : id,
      trailerUrl: trailerUrl,
      tmdbId: String(m.id),
      imdbId: m.imdb_id || String(m.id),
      isTv,
      tagline: m.tagline || "",
      title: isTv ? m.name : m.title,
      originalTitle: isTv ? m.original_name : m.original_title,
      originalLanguage: m.original_language || "en",
      description: m.overview,
      posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : "",
      backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/original${m.backdrop_path}` : "",
      year: releaseDate ? parseInt(releaseDate.substring(0, 4)) : new Date().getFullYear(),
      duration: isTv ? (m.episode_run_time?.[0] || 45) : (m.runtime || 120),
      director: director,
      cast: cast,
      logoUrl: logoUrl,
      hasLogo: !!logoUrl,
      castDetails: m.credits?.cast?.filter((c: any) => c.profile_path).slice(0, 16).map((c: any) => ({
        id: String(c.id),
        name: c.name,
        role: c.character,
        imageUrl: `https://image.tmdb.org/t/p/w200${c.profile_path}`
      })) || [],
      similar: (m.similar?.results?.length > 0 ? m.similar.results : (m.recommendations?.results || [])).slice(0, 8).map((sm: any) => ({
        id: String(sm.id) + (isTv ? "-tv" : ""),
        tmdbId: String(sm.id),
        isTv,
        title: isTv ? sm.name : sm.title,
        description: sm.overview,
        posterUrl: sm.poster_path ? `https://image.tmdb.org/t/p/w500${sm.poster_path}` : "",
        backdropUrl: sm.backdrop_path ? `https://image.tmdb.org/t/p/w780${sm.backdrop_path}` : "",
        year: (isTv ? sm.first_air_date : sm.release_date) ? parseInt((isTv ? sm.first_air_date : sm.release_date).substring(0, 4)) : new Date().getFullYear(),
      })) || [],
      genre: m.genres ? m.genres.map((g: any) => g.name) : (isTv ? ["TV Series"] : ["Movie"]),
      voteAverage: m.vote_average,
      isIframeEmbed: true,
      seasons: seasons,
      iframeSrc: isTv ? "" : `https://111movies.net/movie/${m.id}`
    };
    
    // Auto-save logic
    try {
      const DB_PATH = path.join(process.cwd(), "imported_movies.json");
      let data = [];
      if (fs.existsSync(DB_PATH)) {
        try {
          data = JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
        } catch(e) {}
      }
      if (!data.some((existing: any) => existing.id === movieData.id)) {
        data.push(movieData);
        fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf-8");
        const tsCode = `export const importedMoviesData = ${JSON.stringify(data, null, 2)};\n`;
        fs.writeFileSync(path.join(process.cwd(), "src/data/imported_movies.ts"), tsCode, "utf-8");
      }
    } catch(err) {
      console.error("Auto-save failed", err);
    }
    
    res.json({ success: true, movie: movieData });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/playback/:id", async (req, res) => {
  try {
    const { id } = req.params;
    res.json({
      id: id,
      streamUrl: "",
      duration: 0,
      container: "iframe",
      title: "Playback",
      isDirect: false,
      isIframeEmbed: true,
      subtitles: [],
      audios: []
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/tv/:id/season/:season_number", async (req, res) => {
  try {
    const { id, season_number } = req.params;
    let cleanId = id.replace(/(-tv)+$/g, "");
    if (!/^\d+$/.test(cleanId)) {
      const match = importedMoviesData.find((m: any) => m.id === cleanId || m.id === id)
        || allMoviesData.find((m: any) => m.id === cleanId || m.id === id)
        || (heroMoviesData?.heroes || []).find((m: any) => m.id === cleanId || m.id === id);
      if (match && (match.tmdbId || match.providerIds?.Tmdb)) {
        cleanId = String(match.tmdbId || match.providerIds.Tmdb).replace(/(-tv)+$/g, "");
      }
    }
    if (!/^\d+$/.test(cleanId)) {
      return res.status(404).json({ success: false, error: "Invalid TV ID" });
    }
    const url = `https://api.tmdb.org/3/tv/${cleanId}/season/${season_number}?language=en-US`;
    const response = await fetch(url, {
      headers: { "Authorization": `Bearer ${TMDB_ACCESS_TOKEN}`, "Accept": "application/json" }
    });
    if (!response.ok) {
      if (response.status === 404) {
        return res.status(404).json({ success: false, error: "Season not found" });
      }
      throw new Error(`TMDB fetch failed (${response.status})`);
    }
    const seasonData = await response.json();
    
    const episodes = (seasonData.episodes || []).map((ep: any) => ({
      id: ep.id,
      episode_number: ep.episode_number,
      name: ep.name,
      overview: ep.overview,
      stillUrl: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : "",
      air_date: ep.air_date,
      runtime: ep.runtime
    }));
    
    res.json({ success: true, episodes });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/stream-proxy", async (req, res) => {
  try {
    const targetUrl = req.query.url as string;
    const referer = (req.query.referer as string) || "https://cinemaos.live/";
    if (!targetUrl) return res.status(400).send("Missing url parameter");

    let origin = "https://cinemaos.live";
    try {
      origin = new URL(referer).origin;
    } catch(e) {}

    const fetchHeaders: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Referer": referer,
      "Origin": origin
    };

    const response = await fetch(targetUrl, { headers: fetchHeaders });

    if (!response.ok) {
      return res.status(response.status).send(`Proxy fetch failed with status ${response.status}: ${response.statusText}`);
    }

    const contentType = response.headers.get("content-type") || "";
    
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");

    if (targetUrl.includes(".m3u8") || contentType.includes("mpegurl") || contentType.includes("m3u8")) {
      const text = await response.text();
      const baseUrl = targetUrl.substring(0, targetUrl.lastIndexOf('/') + 1);

      const lines = text.split('\n');
      const rewrittenLines = lines.map(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          if (trimmed.includes('URI="')) {
            return trimmed.replace(/URI="([^"]+)"/g, (_match, p1) => {
              const fullUri = p1.startsWith('http') ? p1 : new URL(p1, baseUrl).href;
              return `URI="/api/stream-proxy?url=${encodeURIComponent(fullUri)}&referer=${encodeURIComponent(referer)}"`;
            });
          }
          return line;
        }
        const fullSegmentUrl = trimmed.startsWith('http') ? trimmed : new URL(trimmed, baseUrl).href;
        return `/api/stream-proxy?url=${encodeURIComponent(fullSegmentUrl)}&referer=${encodeURIComponent(referer)}`;
      });

      res.setHeader("Content-Type", "application/x-mpegURL");
      return res.send(rewrittenLines.join('\n'));
    }

    res.setHeader("Content-Type", contentType || "application/octet-stream");
    const arrayBuffer = await response.arrayBuffer();
    return res.send(Buffer.from(arrayBuffer));

  } catch (error: any) {
    console.error("Stream Proxy Error:", error);
    res.status(500).send(error.message);
  }
});

app.get("/api/extract-stream", async (req, res) => {
  try {
    const { id, isTv, season, episode } = req.query;
    if (!id) return res.status(400).json({ success: false, error: "Missing tmdb id" });

    const cleanId = String(id).replace("-tv", "");
    const isTvShow = isTv === "true" || String(id).includes("-tv");
    
    // Attempt multi-source stream extraction
    // Source 1: Direct test proxy stream
    const testUrl = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";
    
    res.json({
      success: true,
      extractedUrl: `/api/stream-proxy?url=${encodeURIComponent(testUrl)}&referer=${encodeURIComponent("https://test-streams.mux.dev")}`,
      rawUrl: testUrl,
      provider: "Direct Stream Proxy (Clean Native Player)"
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Vite & Static file serving
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const assetsPath = path.join(distPath, 'assets');
    
    app.use('/assets', express.static(assetsPath, {
      maxAge: '1y',
      immutable: true,
      setHeaders: (res, p) => {
        if (p.endsWith('.js') || p.endsWith('.css') || p.endsWith('.woff2') || p.endsWith('.png') || p.endsWith('.jpg')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    }));
    
    app.use(express.static(distPath, {
      setHeaders: (res, path) => {
        if (path.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    }));
    
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log("Server running on port " + PORT);
  });
}

startServer();
