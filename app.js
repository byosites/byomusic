import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  increment
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const $ = id => document.getElementById(id);
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const audio = $('audio');

let songs = [];
let queue = [];
let current = -1;
let user = null;
let register = false;
let unsubSession = null;
let unsubComments = null;
const liked = new Set();
const followedArtists = new Set();

// Unique device session token for single-user enforcement
const DEVICE_SESSION_ID = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;

const toast = msg => {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => t.classList.remove('show'), 2800);
};

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

const safeUrl = u => {
  try {
    const parsed = new URL(String(u || ''), window.location.origin);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
};

const time = s => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
};

function requireAuth(actionLabel = 'continue') {
  if (user) return true;
  toast(`Sign in or create an account to ${actionLabel}.`);
  $('authDialog').showModal();
  return false;
}

/* ---------------- SINGLE-SESSION SILENT FORCE LOGOUT ---------------- */
async function registerSingleSession(u) {
  if (unsubSession) {
    unsubSession();
    unsubSession = null;
  }
  const userRef = doc(db, 'users', u.uid);
  await setDoc(
    userRef,
    {
      email: u.email,
      activeSessionId: DEVICE_SESSION_ID,
      lastLoginAt: serverTimestamp()
    },
    { merge: true }
  );

  // Listen for another device taking over this account
  unsubSession = onSnapshot(userRef, snap => {
    const data = snap.data();
    if (data?.activeSessionId && data.activeSessionId !== DEVICE_SESSION_ID) {
      // Silent force logout on older device
      if (unsubSession) unsubSession();
      signOut(auth).catch(() => {});
    }
  });
}

/* ---------------- 3-LINE MORE DRAWER & INFO PANELS ---------------- */
function toggleDrawer(open) {
  const show = typeof open === 'boolean' ? open : $('moreDrawer').classList.contains('hidden');
  $('moreDrawer').classList.toggle('hidden', !show);
  $('drawerBackdrop').classList.toggle('hidden', !show);
  $('menuToggle').setAttribute('aria-expanded', String(show));
}

$('menuToggle').onclick = () => toggleDrawer();
$('closeDrawer').onclick = () => toggleDrawer(false);
$('drawerBackdrop').onclick = () => toggleDrawer(false);

async function openInfoPanel(panel) {
  toggleDrawer(false);
  const box = $('infoPanel');
  box.classList.remove('hidden');

  if (panel === 'pricing') {
    box.innerHTML = `
      <span class="eyebrow">ECOCASH PAYMENTS ONLY</span>
      <h2>Simple, Local Pricing</h2>
      <p class="muted">All purchases and VIP upgrades are processed exclusively via <b>EcoCash</b> through our official WhatsApp desk: <b>0789706161</b>.</p>
      <div class="song-grid" style="margin-top:14px;">
        <div class="song-card glass">
          <span class="pill">FREE</span>
          <h3>Standard Streaming</h3>
          <p>Stream free Zimbabwean releases online with a free account.</p>
        </div>
        <div class="song-card glass">
          <span class="pill">SINGLE TRACK</span>
          <h3>Pay-Per-Download</h3>
          <p>Pay the track price via EcoCash → send proof to WhatsApp <b>0789706161</b> → receive a single-use download code.</p>
        </div>
        <div class="song-card glass">
          <span class="pill">VIP PASS</span>
          <h3>VIP Streaming</h3>
          <p>Unlock exclusive VIP tracks via EcoCash confirmation on WhatsApp <b>0789706161</b>.</p>
        </div>
      </div>`;
  } else if (panel === 'rankings') {
    box.innerHTML = `<span class="eyebrow">COMMUNITY CHART</span><h2>Artists & Star Rankings</h2><p class="muted">Loading top-rated artists...</p>`;
    const artistMap = new Map();
    songs.forEach(s => {
      const key = s.artistId || s.artist || 'Unknown';
      const entry = artistMap.get(key) || {
        id: s.artistId || '',
        name: s.artist || 'Unknown Artist',
        tracks: 0,
        ratingSum: 0,
        ratingCount: 0,
        followers: s.artistFollowers || 0
      };
      entry.tracks += 1;
      entry.ratingSum += (s.ratingAvg || 0) * (s.ratingCount || 0);
      entry.ratingCount += s.ratingCount || 0;
      artistMap.set(key, entry);
    });
    const ranked = [...artistMap.values()].sort((a, b) => {
      const avgA = a.ratingCount ? a.ratingSum / a.ratingCount : 0;
      const avgB = b.ratingCount ? b.ratingSum / b.ratingCount : 0;
      return avgB - avgA || b.tracks - a.tracks;
    });

    box.innerHTML = `
      <span class="eyebrow">AVAILABLE ARTISTS & RANKINGS</span>
      <h2>Top Ranked Artists</h2>
      <div class="song-grid" style="margin-top:12px;">
        ${ranked
          .map((a, idx) => {
            const avg = a.ratingCount ? (a.ratingSum / a.ratingCount).toFixed(1) : 'New';
            return `
              <div class="song-card glass">
                <span class="pill">#${idx + 1} • ${avg} ★</span>
                <h3>${esc(a.name)}</h3>
                <p>${a.tracks} published track(s) • ${a.ratingCount} ratings</p>
              </div>`;
          })
          .join('') || '<p class="muted">No ranked artists yet.</p>'}
      </div>`;
  } else if (panel === 'about') {
    box.innerHTML = `
      <span class="eyebrow">ABOUT US</span>
      <h2>BYOMUSIC — Bulawayo to the World</h2>
      <p>BYOMUSIC is dedicated to showcasing Zimbabwean artists across Zim Dancehall, Amapiano, Hip-Hop, Afrobeats, and Sungura—connecting local creators directly with listeners worldwide.</p>`;
  } else if (panel === 'help') {
    box.innerHTML = `
      <span class="eyebrow">HELP & SUPPORT</span>
      <h2>How BYOMUSIC Works</h2>
      <ul style="line-height:1.8; margin-top:8px;">
        <li><b>Account Required:</b> Sign in or create a free account to rate songs, comment, follow artists, and download tracks.</li>
        <li><b>EcoCash Downloads:</b> Click Download on any song, pay via EcoCash, and message <b>0789706161</b> on WhatsApp for your single-use approval code.</li>
        <li><b>Code Expiry:</b> Approval codes work once and expire immediately after your download begins.</li>
        <li><b>Artists:</b> Artist accounts are issued by Admin. Once approved, log in at <a href="artist.html">Artist Studio</a>.</li>
      </ul>`;
  }
}

document.querySelectorAll('[data-panel]').forEach(btn => {
  btn.onclick = () => openInfoPanel(btn.dataset.panel);
});

/* ---------------- RESIZABLE, HIDEABLE & FULLSCREEN PLAYER ---------------- */
const playerEl = $('player');
const resizeHandle = $('playerResizeHandle');
let resizing = false;

resizeHandle.onmousedown = e => {
  if (playerEl.classList.contains('fullscreen')) return;
  resizing = true;
  e.preventDefault();
};
window.onmousemove = e => {
  if (!resizing) return;
  const newHeight = Math.min(Math.max(window.innerHeight - e.clientY, 78), window.innerHeight * 0.7);
  playerEl.style.height = `${newHeight}px`;
};
window.onmouseup = () => {
  resizing = false;
};

$('hidePlayerBtn').onclick = () => {
  playerEl.classList.remove('fullscreen');
  $('fullscreenView').classList.add('hidden');
  playerEl.classList.add('player-hidden');
  $('miniTabTitle').textContent = $('nowTitle').textContent;
  $('showPlayerTab').classList.remove('hidden');
};

$('showPlayerTab').onclick = () => {
  playerEl.classList.remove('player-hidden');
  $('showPlayerTab').classList.add('hidden');
};

$('fullscreenPlayerBtn').onclick = () => {
  const active = playerEl.classList.toggle('fullscreen');
  $('fullscreenView').classList.toggle('hidden', !active);
  if (active && songs[current]) loadSongEngagement(songs[current]);
};

$('exitFullscreenBtn').onclick = () => {
  playerEl.classList.remove('fullscreen');
  $('fullscreenView').classList.add('hidden');
};

/* ---------------- LOAD & RENDER SONGS ---------------- */
async function loadSongs() {
  try {
    const snap = await getDocs(
      query(collection(db, 'songs'), where('status', '==', 'published'))
    );
    songs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    songs.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    queue = [...songs];
    renderSongs(songs);
    if (!songs.length) {
      $('songGrid').innerHTML =
        '<div class="empty glass">No releases yet. Check back soon — new Zimbabwean music is on the way.</div>';
    }
  } catch (err) {
    console.error(err);
    $('songGrid').innerHTML =
      '<div class="empty glass">Unable to load music library right now.</div>';
  }
}

function renderSongs(list) {
  const grid = $('songGrid');
  if (!list.length) {
    grid.innerHTML = '<div class="empty glass">No matching tracks found.</div>';
    return;
  }

  grid.innerHTML = list
    .map(s => {
      const art = safeUrl(s.artworkUrl);
      const avg = s.ratingCount ? Number(s.ratingAvg || 0).toFixed(1) : '—';
      const priceTag = s.access === 'paid' ? `$${Number(s.price || 1).toFixed(2)}` : (s.access || 'free').toUpperCase();
      const isLiked = liked.has(s.id);
      return `
        <article class="song-card glass" data-song="${esc(s.id)}">
          <div class="cover">${art ? `<img src="${esc(art)}" alt="${esc(s.title)} cover">` : '♫'}</div>
          <h3>${esc(s.title)}</h3>
          <p>${esc(s.artist)} • <span class="gold">${avg} ★</span></p>
          <div class="song-actions">
            <span class="pill">${esc(priceTag)}</span>
            <div>
              <button type="button" class="iconbtn" data-download="${esc(s.id)}" title="Download via EcoCash">⬇</button>
              <button type="button" class="iconbtn like${isLiked ? ' active' : ''}" data-like="${esc(s.id)}">${isLiked ? '♥' : '♡'}</button>
            </div>
          </div>
        </article>`;
    })
    .join('');

  grid.querySelectorAll('[data-song]').forEach(el => {
    el.onclick = e => {
      if (e.target.closest('[data-like]') || e.target.closest('[data-download]')) return;
      queue = [...list];
      playSong(el.dataset.song);
    };
  });

  grid.querySelectorAll('[data-like]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      toggleLike(btn.dataset.like);
    };
  });

  grid.querySelectorAll('[data-download]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const song = songs.find(x => x.id === btn.dataset.download);
      if (song) openPaymentModal(song);
    };
  });
}

async function playSong(id) {
  if (!requireAuth('stream music')) return;

  const pool = queue.length ? queue : songs;
  const idx = pool.findIndex(s => s.id === id);
  const track = idx >= 0 ? pool[idx] : songs.find(s => s.id === id);
  if (!track) return;

  current = idx >= 0 ? idx : songs.findIndex(s => s.id === track.id);
  $('nowTitle').textContent = track.title || 'Untitled';
  $('nowArtist').textContent = track.artist || 'BYOMUSIC';
  $('fsTitle').textContent = track.title || 'Untitled';
  $('fsArtist').textContent = track.artist || 'BYOMUSIC';
  $('fsLyrics').textContent = track.lyrics || 'No lyrics provided for this release.';

  const art = safeUrl(track.artworkUrl);
  $('nowCover').innerHTML = art ? `<img src="${esc(art)}" alt="">` : '♫';
  $('fsCover').innerHTML = art ? `<img src="${esc(art)}" alt="">` : '♫';

  loadSongEngagement(track);
  audio.src = track.streamUrl || '/api/stream/' + encodeURIComponent(track.id);

  try {
    await audio.play();
    $('playBtn').textContent = 'Ⅱ';
    updateDoc(doc(db, 'songs', track.id), { plays: increment(1) }).catch(() => {});
  } catch {
    toast('Playback unavailable. Check your connection or song access.');
  }
}

/* ---------------- STAR RATINGS, FOLLOWS & COMMENTS ---------------- */
function loadSongEngagement(track) {
  const avg = track.ratingCount ? Number(track.ratingAvg || 0).toFixed(1) : '0.0';
  $('ratingSummary').textContent = `${avg} ★ (${track.ratingCount || 0} ratings)`;

  // Follow button state
  const artistKey = track.artistId || track.artist;
  const isFollowing = followedArtists.has(artistKey);
  $('followArtistBtn').textContent = isFollowing ? '✓ Following Artist' : '+ Follow Artist';
  $('followArtistBtn').onclick = () => toggleFollowArtist(artistKey, track.artist);

  // Live comments listener
  if (unsubComments) unsubComments();
  const commentsQuery = query(
    collection(db, 'songs', track.id, 'comments'),
    orderBy('createdAt', 'desc'),
    limit(30)
  );
  unsubComments = onSnapshot(commentsQuery, snap => {
    $('commentsList').innerHTML = snap.docs.length
      ? snap.docs
          .map(d => {
            const c = d.data();
            return `<div class="comment-item"><b>${esc(c.userName || 'Listener')}</b><p class="tiny">${esc(c.text)}</p></div>`;
          })
          .join('')
      : '<p class="tiny muted">No comments yet. Be the first!</p>';
  });
}

document.querySelectorAll('#starRating [data-star]').forEach(btn => {
  btn.onclick = async () => {
    if (!requireAuth('rate this song')) return;
    const track = queue[current] || songs[current];
    if (!track) return;
    const stars = Number(btn.dataset.star);
    try {
      await setDoc(doc(db, 'songs', track.id, 'ratings', user.uid), {
        stars,
        userId: user.uid,
        updatedAt: serverTimestamp()
      });
      // Recalculate rating rollup
      const snap = await getDocs(collection(db, 'songs', track.id, 'ratings'));
      let sum = 0;
      snap.forEach(d => (sum += Number(d.data().stars || 0)));
      const count = snap.size;
      const avg = count ? sum / count : 0;
      await updateDoc(doc(db, 'songs', track.id), { ratingAvg: avg, ratingCount: count });
      track.ratingAvg = avg;
      track.ratingCount = count;
      $('ratingSummary').textContent = `${avg.toFixed(1)} ★ (${count} ratings)`;
      toast(`Rated ${stars} ★`);
    } catch (err) {
      toast(err.message || 'Could not save rating.');
    }
  };
});

async function toggleFollowArtist(artistKey, artistName) {
  if (!requireAuth('follow artists')) return;
  const followRef = doc(db, 'artists', encodeURIComponent(artistKey), 'followers', user.uid);
  try {
    if (followedArtists.has(artistKey)) {
      await deleteDoc(followRef);
      followedArtists.delete(artistKey);
      toast(`Unfollowed ${artistName}`);
    } else {
      await setDoc(followRef, { userId: user.uid, followedAt: serverTimestamp() });
      followedArtists.add(artistKey);
      toast(`Following ${artistName}`);
    }
    $('followArtistBtn').textContent = followedArtists.has(artistKey)
      ? '✓ Following Artist'
      : '+ Follow Artist';
  } catch (err) {
    toast(err.message || 'Could not update follow.');
  }
}

$('commentForm').onsubmit = async e => {
  e.preventDefault();
  if (!requireAuth('post a comment')) return;
  const track = queue[current] || songs[current];
  if (!track) return;
  const text = $('commentInput').value.trim();
  if (!text) return;
  try {
    await addDoc(collection(db, 'songs', track.id, 'comments'), {
      userId: user.uid,
      userName: user.email.split('@')[0],
      text,
      createdAt: serverTimestamp()
    });
    $('commentInput').value = '';
  } catch (err) {
    toast(err.message || 'Failed to post comment.');
  }
};

/* ---------------- ECOCASH WHATSAPP + SINGLE-USE EXPIRING CODE ---------------- */
let pendingDownloadSong = null;

function openPaymentModal(song) {
  if (!requireAuth('download songs')) return;
  pendingDownloadSong = song;
  const price = Number(song.price || 1).toFixed(2);
  $('paySongInfo').textContent = `${song.title} — ${song.artist} ($${price} USD via EcoCash)`;
  const msg = encodeURIComponent(
    `Hello BYOMUSIC Admin, I want to pay via EcoCash for "${song.title}" by ${song.artist} ($${price}). Account: ${user.email}`
  );
  $('whatsappPayLink').href = `https://wa.me/263789706161?text=${msg}`;
  $('paymentDialog').showModal();
}

$('buyDownloadBtn').onclick = () => {
  const track = queue[current] || songs[current];
  if (!track) return toast('Select a song first.');
  openPaymentModal(track);
};
$('fsBuyBtn').onclick = () => $('buyDownloadBtn').click();

$('redeemCodeForm').onsubmit = async e => {
  e.preventDefault();
  if (!requireAuth('redeem download code') || !pendingDownloadSong) return;

  const rawCode = $('approvalCodeInput').value.trim().toUpperCase();
  if (!rawCode) return;

  try {
    const codeRef = doc(db, 'approvalCodes', rawCode);
    const snap = await getDoc(codeRef);

    if (!snap.exists()) {
      toast('Invalid approval code.');
      return;
    }

    const codeData = snap.data();
    if (codeData.used === true) {
      toast('This approval code has already been used and expired.');
      return;
    }
    if (codeData.songId && codeData.songId !== pendingDownloadSong.id) {
      toast('This code is assigned to a different track.');
      return;
    }

    // Expire code immediately upon download
    await updateDoc(codeRef, {
      used: true,
      usedBy: user.uid,
      usedAt: serverTimestamp()
    });

    // Record user purchase
    await setDoc(doc(db, 'users', user.uid, 'purchases', pendingDownloadSong.id), {
      songId: pendingDownloadSong.id,
      title: pendingDownloadSong.title,
      artist: pendingDownloadSong.artist,
      codeUsed: rawCode,
      purchasedAt: serverTimestamp()
    });

    // Trigger file download
    const downloadUrl =
      pendingDownloadSong.downloadUrl ||
      pendingDownloadSong.streamUrl ||
      `/api/download/${encodeURIComponent(pendingDownloadSong.id)}?code=${encodeURIComponent(rawCode)}`;

    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = `${pendingDownloadSong.artist} - ${pendingDownloadSong.title}.mp3`;
    document.body.appendChild(a);
    a.click();
    a.remove();

    $('paymentDialog').close();
    $('redeemCodeForm').reset();
    toast('Download started! Your approval code is now expired.');
  } catch (err) {
    toast(err.message || 'Code verification failed.');
  }
};

/* ---------------- PLAYER CONTROLS, VIEWS & AUTH ---------------- */
function toggleLike(id) {
  if (!requireAuth('like songs')) return;
  if (liked.has(id)) {
    liked.delete(id);
    toast('Removed from liked songs');
  } else {
    liked.add(id);
    toast('Added to liked songs');
  }
  renderSongs(songs);
}

$('likeCurrent').onclick = () => {
  const track = queue[current] || songs[current];
  if (track) toggleLike(track.id);
};

$('playBtn').onclick = () => {
  if (!requireAuth('play music')) return;
  if (!audio.src) {
    if (songs[0]) playSong(songs[0].id);
    return;
  }
  if (audio.paused) audio.play();
  else audio.pause();
};

audio.onplay = () => ($('playBtn').textContent = 'Ⅱ');
audio.onpause = () => ($('playBtn').textContent = '▶');
audio.ontimeupdate = () => {
  $('seek').value = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
  $('currentTime').textContent = time(audio.currentTime);
  $('duration').textContent = time(audio.duration);
};
$('seek').oninput = () => {
  if (audio.duration) audio.currentTime = audio.duration * (+$('seek').value / 100);
};
$('volume').oninput = () => (audio.volume = +$('volume').value);
$('nextBtn').onclick = () => {
  if (queue.length) playSong(queue[(current + 1) % queue.length].id);
};
$('prevBtn').onclick = () => {
  if (queue.length) playSong(queue[(current - 1 + queue.length) % queue.length].id);
};
audio.onended = () => $('nextBtn').click();

$('searchInput').oninput = e => {
  const v = e.target.value.trim().toLowerCase();
  renderSongs(
    v ? songs.filter(s => `${s.title || ''} ${s.artist || ''}`.toLowerCase().includes(v)) : songs
  );
  $('sectionTitle').textContent = v ? 'Search results' : 'Made for you';
};

document.querySelectorAll('[data-view]').forEach(btn => {
  btn.onclick = () => {
    const view = btn.dataset.view;
    if (['library', 'liked', 'purchases'].includes(view) && !requireAuth('view your library')) return;
    toggleDrawer(false);
    $('infoPanel').classList.add('hidden');
    document.querySelectorAll('[data-view]').forEach(el => {
      el.classList.toggle('active', el.dataset.view === view);
      el.classList.toggle('selected', el.dataset.view === view);
    });
    $('sectionTitle').textContent =
      {
        home: 'Made for you',
        library: 'Your library',
        radio: 'Live radio',
        trending: 'Trending',
        liked: 'Liked songs',
        purchases: 'My Downloads'
      }[view] || 'Music';

    if (view === 'liked') renderSongs(songs.filter(s => liked.has(s.id)));
    else if (view === 'trending') renderSongs([...songs].sort((a, b) => (b.plays || 0) - (a.plays || 0)));
    else renderSongs(songs);
  };
});

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.onclick = () => btn.closest('dialog')?.close();
});

$('loginBtn').onclick = () => $('authDialog').showModal();
$('profileBtn').onclick = async () => {
  if (confirm('Sign out of BYOMUSIC?')) await signOut(auth);
};

$('switchAuth').onclick = () => {
  register = !register;
  $('authHeading').textContent = register ? 'Create account' : 'Sign in';
  $('authForm').querySelector('button[type="submit"]').textContent = register
    ? 'Create account'
    : 'Continue';
  $('authToggle').firstChild.textContent = register ? 'Already registered? ' : 'New here? ';
  $('switchAuth').textContent = register ? 'Sign in' : 'Create an account';
};

$('authForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    if (register) {
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
    $('authDialog').close();
    $('authForm').reset();
    toast('Signed in.');
  } catch (err) {
    toast(err.message || 'Authentication failed.');
  }
};

onAuthStateChanged(auth, async u => {
  user = u;
  $('loginBtn').classList.toggle('hidden', !!u);
  $('profileBtn').classList.toggle('hidden', !u);
  if (u) {
    $('profileBtn').textContent = (u.email || 'U')[0].toUpperCase();
    await registerSingleSession(u);
  } else {
    liked.clear();
    followedArtists.clear();
    if (unsubSession) unsubSession();
  }
});

$('exploreBtn').onclick = () => $('songGrid').scrollIntoView({ behavior: 'smooth' });
$('seeAll').onclick = () => renderSongs(songs);
$('year').textContent = new Date().getFullYear();

loadSongs();
