/** Personalized educational video recommendations for the Learning workspace. */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ExternalLink,
  GraduationCap,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Video
} from 'lucide-react';
import { Button, Badge } from '../ui';
import { api } from '../../services/api/client';

function getYouTubeId(url = '') {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be' || parsed.hostname.endsWith('.youtu.be')) {
      return parsed.pathname.slice(1).split('/')[0] || null;
    }
    if (parsed.hostname.endsWith('youtube.com')) {
      if (parsed.pathname === '/watch') return parsed.searchParams.get('v');
      const match = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/);
      return match?.[1] || null;
    }
  } catch {
    return null;
  }
  return null;
}

function formatDuration(minutes) {
  if (!Number.isFinite(Number(minutes)) || Number(minutes) <= 0) return null;
  const value = Math.round(Number(minutes));
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return hours ? `${hours}:${String(remainder).padStart(2, '0')}:00` : `${remainder}:00`;
}

function VideoThumbnail({ video, completed }) {
  const [imageFailed, setImageFailed] = useState(false);
  const youtubeId = getYouTubeId(video.videoUrl);
  const thumbnailUrl = youtubeId ? `https://i.ytimg.com/vi/${encodeURIComponent(youtubeId)}/hqdefault.jpg` : null;
  const duration = formatDuration(video.durationMinutes);

  return (
    <div className="relative aspect-video overflow-hidden bg-gradient-to-br from-[#123F30] via-[#176B4D] to-[#8FC9AE]">
      {thumbnailUrl && !imageFailed && (
        <img
          src={thumbnailUrl}
          alt={`Video preview: ${video.title}`}
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.045]"
        />
      )}
      {(!thumbnailUrl || imageFailed) && (
        <div className="absolute inset-0 flex items-center justify-center text-white/35" aria-hidden="true">
          <Video className="h-14 w-14" strokeWidth={1.2} />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/5 to-black/10 opacity-80 transition-opacity group-hover:opacity-100" />
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="flex h-12 w-12 translate-y-1 items-center justify-center rounded-full border border-white/60 bg-black/45 text-white opacity-0 shadow-lg backdrop-blur-sm transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
          <Play className="ml-0.5 h-5 w-5 fill-current" />
        </span>
      </div>
      {duration && (
        <span className="absolute bottom-2 right-2 rounded-md bg-black/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-white">
          {duration}
        </span>
      )}
      {completed && (
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-[#14583E]/90 px-2 py-1 text-[10px] font-semibold text-white shadow-sm">
          <Check className="h-3 w-3" /> Completed
        </span>
      )}
    </div>
  );
}

export function EducationalVideoRecommendationsSection({ onDiscussVideoWithNexa, showToast }) {
  const [videoData, setVideoData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState(null);

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.request('/api/study/videos?limit=12');
      if (!res?.success) throw new Error(res?.message || 'Video recommendations could not be loaded.');
      setVideoData(res);
    } catch (err) {
      console.warn('Failed to load video recommendations:', err.message);
      setError(err.message || 'Video recommendations could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchVideos(); }, [fetchVideos]);

  const handleVideoClick = async (video) => {
    if (!video.videoUrl) return;
    window.open(video.videoUrl, '_blank', 'noopener,noreferrer');
    if (video.viewStatus !== 'unwatched') return;
    try {
      await api.request('/api/study/videos/progress', {
        method: 'POST',
        body: JSON.stringify({ videoId: video.id, status: 'viewed' })
      });
      setVideoData(prev => prev && ({
        ...prev,
        videos: prev.videos.map(v => v.id === video.id ? { ...v, viewStatus: 'viewed' } : v)
      }));
    } catch (err) {
      console.warn('Failed to track video view:', err.message);
    }
  };

  const handleToggleCompletion = async (event, video) => {
    event.stopPropagation();
    const newStatus = video.viewStatus === 'completed' ? 'viewed' : 'completed';
    setUpdatingId(video.id);
    try {
      await api.request('/api/study/videos/progress', {
        method: 'POST',
        body: JSON.stringify({ videoId: video.id, status: newStatus })
      });
      setVideoData(prev => prev && ({
        ...prev,
        videos: prev.videos.map(v => v.id === video.id ? { ...v, viewStatus: newStatus } : v)
      }));
      showToast?.({
        type: 'success',
        title: newStatus === 'completed' ? 'Video Completed' : 'Progress Updated',
        message: newStatus === 'completed' ? `Marked "${video.title}" as completed!` : `Status updated for "${video.title}"`
      });
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: err.message || 'Failed to update video progress.' });
    } finally {
      setUpdatingId(null);
    }
  };

  if (loading && !videoData) {
    return (
      <section className="rounded-2xl border border-[#176B4D]/10 bg-white/85 p-5 shadow-sm dark:border-[#AAD2B9]/10 dark:bg-[#10271E]/90 sm:p-6" aria-label="Loading recommended videos">
        <div className="mb-5 flex animate-pulse items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-[#176B4D]/10" />
          <div className="space-y-2"><div className="h-4 w-56 rounded bg-gray-200 dark:bg-white/10" /><div className="h-3 w-72 max-w-[70vw] rounded bg-gray-100 dark:bg-white/5" /></div>
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map(item => <div key={item} className="animate-pulse overflow-hidden rounded-xl border border-black/5 dark:border-white/5"><div className="aspect-video bg-gray-100 dark:bg-white/5" /><div className="space-y-3 p-4"><div className="h-4 w-4/5 rounded bg-gray-200 dark:bg-white/10" /><div className="h-3 w-2/3 rounded bg-gray-100 dark:bg-white/5" /></div></div>)}
        </div>
      </section>
    );
  }

  const videos = videoData?.videos || [];
  const header = (
    <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#176B4D]/10 text-[#176B4D] dark:bg-[#176B4D]/20 dark:text-[#A7F3D0]"><Video className="h-5 w-5" /></div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold tracking-tight text-ink dark:text-white sm:text-lg">Recommended for you</h2>
            <Badge variant="academic" className="dark:bg-[#176B4D]/20 dark:text-[#B8E5C8] dark:border-[#8FC9AE]/20 dark:shadow-none">Verified sources</Badge>
            {videoData?.recommendationDate && <Badge variant="neutral">Daily picks · {videoData.recommendationDate}</Badge>}
          </div>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted dark:text-white/65 sm:text-sm">
            {videoData?.rationale || 'Expert lectures and tutorials selected around your studies.'}
            {videoData?.courseOfStudy ? <span className="font-medium text-[#176B4D] dark:text-[#A7F3D0]"> · {videoData.courseOfStudy}</span> : null}
          </p>
        </div>
      </div>
      <Button variant="ghost" size="sm" onClick={fetchVideos} icon={RotateCcw} className="self-start text-xs text-muted hover:text-ink sm:self-center">Refresh</Button>
    </div>
  );

  if (error && !videoData) {
    return <section className="rounded-2xl border border-[#176B4D]/10 bg-white/85 p-5 shadow-sm dark:border-[#AAD2B9]/10 dark:bg-[#10271E]/90 sm:p-6">{header}<div role="alert" className="rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-5 text-center dark:border-rose-300/10 dark:bg-rose-400/5"><p className="text-sm font-semibold text-rose-800 dark:text-rose-200">We couldn’t load your video recommendations.</p><p className="mt-1 text-xs text-rose-700/80 dark:text-rose-200/70">{error}</p><Button variant="secondary" size="sm" onClick={fetchVideos} icon={RotateCcw} className="mt-3">Try again</Button></div></section>;
  }

  return (
    <section className="rounded-2xl border border-[#176B4D]/10 bg-white/85 p-5 shadow-[0_12px_32px_-24px_rgba(18,63,48,0.3)] backdrop-blur-sm dark:border-[#AAD2B9]/10 dark:bg-[#10271E]/90 sm:p-6">
      {header}
      {videos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#176B4D]/20 bg-[#176B4D]/[0.025] px-4 py-10 text-center dark:border-[#AAD2B9]/15 dark:bg-white/[0.02]">
          <BookOpen className="mx-auto h-8 w-8 text-[#176B4D]/50 dark:text-[#A7F3D0]/50" />
          <p className="mt-3 text-sm font-semibold text-ink dark:text-white">Your next lesson is taking shape</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted dark:text-white/60">There aren’t any video recommendations available right now. Check back after your study profile has refreshed.</p>
          <Button variant="secondary" size="sm" onClick={fetchVideos} icon={RotateCcw} className="mt-4">Refresh recommendations</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {videos.map(video => {
            const isCompleted = video.viewStatus === 'completed';
            const isViewed = video.viewStatus === 'viewed';
            const difficulty = video.difficulty ? video.difficulty.replaceAll('_', ' ') : null;
            return (
              <article key={video.id} className={`group overflow-hidden rounded-xl border bg-white transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-[#123F30]/[0.08] dark:bg-[#142D23] ${isCompleted ? 'border-emerald-600/25 dark:border-[#8FC9AE]/25' : 'border-black/[0.075] hover:border-[#176B4D]/30 dark:border-white/[0.08] dark:hover:border-[#8FC9AE]/25'}`}>
                <button type="button" onClick={() => handleVideoClick(video)} aria-label={`Watch ${video.title}`} className="block w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#176B4D]">
                  <VideoThumbnail video={video} completed={isCompleted} />
                </button>
                <div className="flex min-h-[215px] flex-col p-4">
                  <div className="mb-2 flex min-h-5 items-center gap-1.5 text-[11px] font-semibold text-[#176B4D] dark:text-[#A7F3D0]">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{video.channel || video.publisher}</span>
                    <span title="Verified educational source" className="shrink-0"><CheckCircle2 className="h-3.5 w-3.5" /></span>
                  </div>
                  <button type="button" onClick={() => handleVideoClick(video)} className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D]">
                    <h3 className="line-clamp-2 min-h-[2.75rem] text-sm font-bold leading-snug text-ink transition-colors group-hover:text-[#176B4D] dark:text-[#F1F7F3] dark:group-hover:text-[#B8E5C8]">{video.title}</h3>
                  </button>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {video.subjectName && <span className="inline-flex items-center gap-1 rounded-full bg-[#176B4D]/[0.07] px-2 py-1 text-[10px] font-semibold text-[#176B4D] dark:bg-[#8FC9AE]/10 dark:text-[#B8E5C8]"><BookOpen className="h-3 w-3" />{video.subjectName}</span>}
                    {video.topicName && <span className="max-w-full truncate rounded-full bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-600 dark:bg-white/[0.07] dark:text-white/65">{video.topicName}</span>}
                    {difficulty && <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-medium capitalize text-amber-800 dark:bg-amber-300/10 dark:text-amber-200"><GraduationCap className="h-3 w-3" />{difficulty}</span>}
                  </div>
                  {video.recommendationReason && <p className="mt-3 line-clamp-2 text-[11px] leading-relaxed text-muted dark:text-white/55">{video.recommendationReason}</p>}
                  <div className="mt-auto pt-4">
                    {isViewed && !isCompleted && <p className="mb-2 flex items-center gap-1 text-[10px] font-medium text-blue-700 dark:text-blue-300"><Award className="h-3 w-3" />In progress</p>}
                    <div className="flex flex-col gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                      <button type="button" onClick={() => handleVideoClick(video)} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-[#176B4D] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#12573E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#142D23]"><Play className="h-3.5 w-3.5 fill-current" />Watch Video<ExternalLink className="h-3 w-3 opacity-75" /></button>
                      <div className="grid grid-cols-2 gap-2">
                        {onDiscussVideoWithNexa && <button type="button" onClick={() => onDiscussVideoWithNexa(video)} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#176B4D]/20 px-2 py-2 text-[11px] font-semibold text-[#176B4D] transition-colors hover:bg-[#176B4D]/[0.06] dark:border-[#8FC9AE]/20 dark:text-[#A7F3D0] dark:hover:bg-[#8FC9AE]/10"><Sparkles className="h-3.5 w-3.5" />Discuss with NEXA</button>}
                        <button type="button" onClick={event => handleToggleCompletion(event, video)} disabled={updatingId === video.id} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors disabled:cursor-wait disabled:opacity-60 border-black/[0.08] text-slate-600 hover:border-[#176B4D]/25 hover:bg-[#176B4D]/[0.04] dark:border-white/10 dark:text-white/70 dark:hover:bg-white/[0.06]">
                          {isCompleted ? <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300" />Completed</> : <><Check className="h-3.5 w-3.5" />Mark Completed</>}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {error && videoData && <p role="status" className="mt-4 text-xs text-rose-700 dark:text-rose-300">Refresh failed. Showing your last loaded recommendations.</p>}
    </section>
  );
}
