import { describe, expect, it } from 'vitest';
import { isSample, isVideo, parseEpisode, parseRelease } from '../../src/core/parser';
import type { ReleaseInfo } from '../../src/core/types';

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const cases: [string, Partial<ReleaseInfo>][] = [
  ['Дюна: Часть вторая / Dune: Part Two (2024) UHD BDRemux 2160p | HDR10 | Dolby Vision | D, P, A', { quality: '2160p', source: 'BDRemux', hdr: 'DV, HDR10', year: 2024, voices: ['Дубляж', 'Многоголосый', 'Авторский'], seasons: [] }],
  ['Матрица / The Matrix (1999) BDRip 1080p | D, P2, L1', { quality: '1080p', source: 'BDRip', year: 1999, voices: ['Дубляж', 'Двухголосый', 'Любительский'] }],
  ['The.Matrix.1999.2160p.UHD.BluRay.x265.10bit.HDR.DTS-HD.MA.TrueHD.7.1.Atmos-SWTYBLZ', { quality: '2160p', source: 'Blu-ray', codec: 'hevc', hdr: 'HDR10', audio: 'TrueHD, DTS', year: 1999 }],
  ['Fargo.S05E03.1080p.WEB.H264-NHTFS', { quality: '1080p', source: 'WEB-DL', codec: 'h264', seasons: [5], episodesFrom: 3, episodesTo: 3 }],
  ['Фарго / Fargo / Сезон: 5 / Серии: 1-10 из 10 (Ной Хоули) [2023, США, триллер, WEB-DL 1080p] MVO (LostFilm) + Original + Sub (Rus, Eng)', { seasons: [5], episodesFrom: 1, episodesTo: 10, episodesTotal: 10, year: 2023, voices: ['Многоголосый', 'Оригинал', 'LostFilm'], subtitles: true, source: 'WEB-DL' }],
  ['Сезон: 2 / Серии: 1-8 из 10', { seasons: [2], episodesFrom: 1, episodesTo: 8, episodesTotal: 10 }],
  ['Breaking Bad S01-S05 1080p BluRay x265', { seasons: range(1, 5), source: 'Blu-ray', codec: 'hevc' }],
  ['Breaking Bad S01-03 720p', { seasons: [1, 2, 3], quality: '720p' }],
  ['The Office S02E05 HDTV XviD', { seasons: [2], episodesFrom: 5, source: 'HDTV', codec: 'xvid' }],
  ['Игра престолов / Game of Thrones / Сезоны: 1-8 (2011-2019) BDRip 1080p', { seasons: range(1, 8), year: 2011 }],
  ['Друзья (1-10 сезоны) DVDRip', { seasons: range(1, 10), source: 'DVDRip', quality: '480p' }],
  ['Чернобыль [01-05 из 05] (2019) WEBRip 2160p', { episodesFrom: 1, episodesTo: 5, episodesTotal: 5, source: 'WEBRip', quality: '2160p', seasons: [] }],
  ['Ведьмак 3 сезон 1-5 серия из 8 WEB-DLRip', { seasons: [3], episodesFrom: 1, episodesTo: 5, episodesTotal: 8, source: 'WEB-DLRip' }],
  ['Шерлок (Второй сезон) HDRip', { seasons: [2], source: 'HDRip' }],
  ['Шерлок 2-й сезон HDTVRip 720p', { seasons: [2], source: 'HDTVRip', quality: '720p' }],
  ['Lost.1x05.DVDRip', { seasons: [1], episodesFrom: 5 }],
  ['House.of.the.Dragon.S02E01-E08.2160p.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H.265', { seasons: [2], episodesFrom: 1, episodesTo: 8, hdr: 'DV, HDR10+', audio: 'EAC3', codec: 'hevc', source: 'WEB-DL' }],
  ['Дом Дракона S02E01-08 из 08 WEB-DL 1080p | HDRezka Studio', { seasons: [2], episodesFrom: 1, episodesTo: 8, episodesTotal: 8, voices: ['HDRezka'] }],
  ['Severance S02 COMPLETE 1080p ATVP WEB-DL DDP5 1 H 264-NTb', { seasons: [2], codec: 'h264', source: 'WEB-DL', audio: 'EAC3' }],
  ['Dark Seasons 1 to 3 Complete 720p', { seasons: [1, 2, 3] }],
  ['Doctor Who Season 4 Episodes 1-13 of 13 BDRip', { seasons: [4], episodesFrom: 1, episodesTo: 13, episodesTotal: 13 }],
  ['1917 (2019) BDRip 1080p | iTunes', { year: 2019, voices: ['iTunes'] }],
  ['Дюна 2 (2024) WEB-DL 1080p | UKR, ENG', { year: 2024, voices: ['Украинский'] }],
  ['Dune Part Two 2024 1080p WEB-DL UA Dub', { voices: ['Дубляж', 'Украинский'] }],
  ['Барбі (2023) 1080p | Так Треба Продакшн', { voices: ['Украинский'] }],
  ['1917.2019.1080p.BluRay.x264.DTS-FGT', { year: 2019, audio: 'DTS' }],
  ['Blade Runner 2049 2017 2160p AV1 Opus', { year: 2017, codec: 'av1', audio: 'Opus' }],
  ['2012 (2009) BDRemux 1080p', { year: 2009, source: 'BDRemux' }],
  ['Oppenheimer 2023 4K HDR10Plus DV', { quality: '2160p', hdr: 'DV, HDR10+' }],
  ['Аватар 2 (2022) TS 1080p', { source: 'TS', year: 2022, seasons: [] }],
  ['Новинка (2025) CAMRip', { source: 'CAM', quality: undefined }],
  ['Брат (1997) BDRip 1080р от мосфильм', { quality: '1080p', year: 1997 }],
  ['Рик и Морти / Rick and Morty [S07] (2023) WEB-DL 1080p | Сыендук', { seasons: [7], year: 2023 }],
  ['Мандалорец С03Е05 WEBRip | Дубляж', { seasons: [3], episodesFrom: 5, voices: ['Дубляж'] }],
  ['Криминальное чтиво / Pulp Fiction [1994, BDRip 720p] 2x Dub + 3x MVO + DVO + 5x AVO (Гаврилов, Гоблин) + Original Eng + Sub Rus', { voices: ['Дубляж', 'Многоголосый', 'Двухголосый', 'Авторский', 'Оригинал', 'Гоблин', 'Гаврилов'], subtitles: true, year: 1994 }],
  ['Original Sin 2001 DVDRip', { voices: [], year: 2001 }],
  ['Терминатор (профессиональный многоголосый) DVD9', { voices: ['Многоголосый'], source: 'DVD', quality: '480p' }],
  ['Кино (2020) HDRip, без субтитров', { subtitles: false }],
  ['Movie 2021 1080p BluRay DD5.1 x264', { audio: 'AC3', codec: 'h264' }],
  ['Movie 2021 1920x1080 WEB-DL AAC2.0', { quality: '1080p', audio: 'AAC', seasons: [] }],
  ['The Wire S01, S02, S03 HDTVRip', { seasons: [1, 2, 3] }],
  ['Сезоны 1, 2 и 3 Клиника DVDRip', { seasons: [1, 2, 3] }],
  ['Атака титанов [ТВ-1] [1-25 из 25] BDRip 1080p AniLibria', { episodesFrom: 1, episodesTo: 25, episodesTotal: 25, voices: ['AniLibria'] }],
  ['Метод Комински (1 сезон: 1-8 серии из 8) WEBRip Кубик в Кубе', { seasons: [1], episodesFrom: 1, episodesTo: 8, episodesTotal: 8, voices: ['Кубик в Кубе'] }],
  ['Во все тяжкие S01E01-S05E16 BDRip', { seasons: range(1, 5), episodesFrom: undefined }],
  ['Severance.S02E10.2160p.WEB-DL.HEVC.EAC3.RHS', { seasons: [2], episodesFrom: 10, voices: ['Red Head Sound'], audio: 'EAC3' }],
  ['Сёгун / Shogun / Сезон: 1 / Серии: 1-3 из ?? WEB-DL', { seasons: [1], episodesFrom: 1, episodesTo: 3, episodesTotal: undefined }],
  ['Тест HLG 2160p HEVC HDTV', { hdr: 'HLG', source: 'HDTV' }],
  ['Film 2160i SDR', { quality: '2160p', hdr: undefined }],
  ['Слово пацана (8 серий) 2023 WEB-DL 1080p', { episodesFrom: 1, episodesTo: 8, episodesTotal: 8, year: 2023 }],
  ['', { seasons: [], voices: [], quality: undefined }],
];

describe('parseRelease', () => {
  it.each(cases)('%s', (title, want) => {
    const got = parseRelease(title);
    for (const k of Object.keys(want) as (keyof ReleaseInfo)[]) expect({ [k]: got[k] }).toEqual({ [k]: want[k] });
  });
});

describe('files', () => {
  it.each<[string, number | undefined, object]>([
    ['Fargo.S05/Fargo.S05E03.1080p.mkv', undefined, { season: 5, episode: 3 }],
    ['Show/Season 2/05. Название серии.mkv', undefined, { season: 2, episode: 5 }],
    ['Show/2 сезон/Серия 7.avi', undefined, { season: 2, episode: 7 }],
    ['[Group] Anime - 12 [1080p][A1B2C3D4].mkv', 1, { season: 1, episode: 12 }],
    ['Show 1x09 720p.mkv', undefined, { season: 1, episode: 9 }],
    ['Show/01.mkv', undefined, { episode: 1 }],
    ['Show.E04.1080p.x264.mkv', 3, { season: 3, episode: 4 }],
    ['The.Matrix.1999.1080p.BluRay.x264.mkv', undefined, {}],
  ])('%s', (p, s, want) => { expect(parseEpisode(p, s)).toEqual(want); });
  it('filters videos and samples', () => {
    expect(isVideo('a/b.MKV')).toBe(true); expect(isVideo('a.srt')).toBe(false);
    expect(isSample('x/Sample/a.mkv', 1e7)).toBe(true); expect(isSample('Sampler.mkv', 1e7)).toBe(false);
  });
});
