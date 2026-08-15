/* ==========================================================================
   CABIN MAINTAINEROS — ULTRA SMOOTH 120FPS SCRIPT (app.js)
   Features: Magic UI "Dia Text Reveal" Luminous Color Band Sweep,
   Scroll-Driven Background Morphing (Black -> White -> Black),
   Live GitHub API, Lenis Smooth Inertia Scroll, GPU-Accelerated Magic Dock
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {

  // ---- 1. LIVE GITHUB API DATA INTEGRATION ----
  (async function fetchLiveGitHubStats() {
    const starCountEl = document.getElementById('header-stars-count');
    const ossStarLabel = document.getElementById('oss-stars-label');

    try {
      const repoRes = await fetch('https://api.github.com/repos/TarunyaProgrammer/Cabin-MaintainerOS');
      if (repoRes.ok) {
        const repoData = await repoRes.json();
        const stars = repoData.stargazers_count;
        if (typeof stars === 'number') {
          if (starCountEl) starCountEl.textContent = `Star ${stars > 0 ? stars : ''}`.trim();
          if (ossStarLabel) ossStarLabel.textContent = `Star on GitHub (${stars})`;
        }
      }
    } catch (err) {
      console.warn('GitHub API rate limit or offline, utilizing bundled metadata.', err);
    }
  })();
  
  // ---- 2. LENIS SILKY-SMOOTH INERTIA SCROLLING ----
  let lenisInstance = null;
  if (typeof Lenis !== 'undefined') {
    lenisInstance = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      smoothWheel: true,
      wheelMultiplier: 0.95,
      touchMultiplier: 1.5,
    });

    function raf(time) {
      lenisInstance.raf(time);
      requestAnimationFrame(raf);
    }
    requestAnimationFrame(raf);

    if (typeof ScrollTrigger !== 'undefined') {
      lenisInstance.on('scroll', ScrollTrigger.update);
      gsap.ticker.lagSmoothing(0);
    }
  }

  // Smooth Anchor Navigation via Lenis
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', (e) => {
      const targetId = anchor.getAttribute('href');
      if (!targetId || targetId === '#') return;
      const targetEl = document.querySelector(targetId);
      if (!targetEl) return;
      e.preventDefault();

      if (lenisInstance) {
        lenisInstance.scrollTo(targetEl, { offset: -60, duration: 1.2 });
      } else {
        targetEl.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  // ---- 3. SCROLL-DRIVEN BACKGROUND COLOR MORPHING (Black -> White -> Black) ----
  (function initScrollThemeMorphing() {
    if (typeof gsap === 'undefined' || typeof ScrollTrigger === 'undefined') return;
    gsap.registerPlugin(ScrollTrigger);

    const body = document.body;

    // Transition 1: Hero (Black) -> Features (White)
    ScrollTrigger.create({
      trigger: '#features',
      start: 'top 75%',
      end: 'top 25%',
      onEnter: () => {
        body.classList.add('light-theme');
      },
      onLeaveBack: () => {
        body.classList.remove('light-theme');
      }
    });

    gsap.to(body, {
      backgroundColor: '#ffffff',
      ease: 'none',
      scrollTrigger: {
        trigger: '#features',
        start: 'top 85%',
        end: 'top 30%',
        scrub: 0.4
      }
    });

    // Transition 2: Screenshots (White) -> Download & Footer (Black)
    ScrollTrigger.create({
      trigger: '#download',
      start: 'top 75%',
      end: 'top 25%',
      onEnter: () => {
        body.classList.remove('light-theme');
      },
      onLeaveBack: () => {
        body.classList.add('light-theme');
      }
    });

    gsap.to(body, {
      backgroundColor: '#000000',
      ease: 'none',
      scrollTrigger: {
        trigger: '#download',
        start: 'top 85%',
        end: 'top 30%',
        scrub: 0.4
      }
    });
  })();

  // ---- 4. MAGIC UI DOCK MAGNIFICATION (GPU ACCELERATED SPRING PHYSICS) ----
  (function initMagicDock() {
    const dock = document.getElementById('magic-dock');
    if (!dock) return;
    const dockItems = dock.querySelectorAll('.dock-item');
    const maxScale = 1.62;
    const effectRadius = 150; // Proximity threshold in px
    let mouseX = null;
    let mouseY = null;
    const currentScales = new Array(dockItems.length).fill(1);
    const targetScales = new Array(dockItems.length).fill(1);
    let animFrame = null;

    // Cache dock center coordinates to eliminate layout thrashing
    let itemCenters = [];
    function cacheItemCenters() {
      itemCenters = Array.from(dockItems).map((item, i) => {
        const rect = item.getBoundingClientRect();
        return {
          el: item,
          index: i,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2
        };
      });
    }
    cacheItemCenters();
    window.addEventListener('resize', cacheItemCenters, { passive: true });
    window.addEventListener('scroll', cacheItemCenters, { passive: true });

    function updatePhysics() {
      let isAnimating = false;

      for (let i = 0; i < itemCenters.length; i++) {
        const item = itemCenters[i];
        if (mouseX !== null && mouseY !== null) {
          const dx = mouseX - item.x;
          const dy = mouseY - item.y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < effectRadius) {
            const factor = Math.cos((dist / effectRadius) * (Math.PI / 2));
            targetScales[i] = 1 + (maxScale - 1) * Math.pow(factor, 1.6);
          } else {
            targetScales[i] = 1;
          }
        } else {
          targetScales[i] = 1;
        }

        // Smooth spring damping
        currentScales[i] += (targetScales[i] - currentScales[i]) * 0.22;

        if (Math.abs(currentScales[i] - targetScales[i]) > 0.002 || targetScales[i] !== 1) {
          isAnimating = true;
        } else {
          currentScales[i] = targetScales[i];
        }

        item.el.style.setProperty('--dock-scale', currentScales[i].toFixed(3));
      }

      if (isAnimating || mouseX !== null) {
        animFrame = requestAnimationFrame(updatePhysics);
      } else {
        animFrame = null;
      }
    }

    function startPhysics() {
      if (!animFrame) {
        animFrame = requestAnimationFrame(updatePhysics);
      }
    }

    function handleMouseMove(e) {
      mouseX = e.clientX;
      mouseY = e.clientY;
      startPhysics();
    }

    function handleMouseLeave() {
      mouseX = null;
      mouseY = null;
      startPhysics();
    }

    if (window.matchMedia('(hover: hover)').matches) {
      dock.addEventListener('mouseenter', () => {
        cacheItemCenters();
        startPhysics();
      }, { passive: true });
      dock.addEventListener('mousemove', handleMouseMove, { passive: true });
      dock.addEventListener('mouseleave', handleMouseLeave, { passive: true });
    }

    // Scroll to Top Button
    const topBtn = document.getElementById('dock-item-top');
    topBtn?.addEventListener('click', () => {
      if (lenisInstance) {
        lenisInstance.scrollTo(0, { duration: 1.4 });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Active Dock Item on Scroll
    const sections = document.querySelectorAll('section[id]');
    function updateActiveDock() {
      const scrollY = window.scrollY + 250;
      sections.forEach(sec => {
        const top = sec.offsetTop;
        const height = sec.offsetHeight;
        const id = sec.getAttribute('id');
        if (scrollY >= top && scrollY < top + height) {
          dockItems.forEach(item => {
            const href = item.getAttribute('href');
            if (href === `#${id}`) {
              item.classList.add('active');
            } else if (href && href.startsWith('#')) {
              item.classList.remove('active');
            }
          });
        }
      });
    }
    window.addEventListener('scroll', updateActiveDock, { passive: true });
  })();

  // ---- 5. BENTO GRID SPOTLIGHT CURSOR TRACKING ----
  (function initSpotlights() {
    const cards = document.querySelectorAll('.spotlight-card');
    cards.forEach(card => {
      let isTicking = false;
      card.addEventListener('mousemove', (e) => {
        if (isTicking) return;
        isTicking = true;
        requestAnimationFrame(() => {
          const rect = card.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          card.style.setProperty('--mouse-x', `${x}px`);
          card.style.setProperty('--mouse-y', `${y}px`);
          isTicking = false;
        });
      }, { passive: true });
    });
  })();

  // ---- 6. 3D HERO LAPTOP GYRO / MOUSE PERSPECTIVE TILT ----
  (function initHero3DTilt() {
    const wrapper = document.getElementById('hero-3d-wrapper');
    const chassis = document.getElementById('hero-3d-chassis');
    if (!wrapper || !chassis) return;

    let targetRotateX = 0;
    let targetRotateY = 0;
    let currentRotateX = 0;
    let currentRotateY = 0;
    let isHovering = false;
    let rafId = null;

    function renderTilt() {
      currentRotateX += (targetRotateX - currentRotateX) * 0.12;
      currentRotateY += (targetRotateY - currentRotateY) * 0.12;

      chassis.style.transform = `perspective(1200px) rotateX(${currentRotateX.toFixed(2)}deg) rotateY(${currentRotateY.toFixed(2)}deg) scale3d(${isHovering ? 1.02 : 1}, ${isHovering ? 1.02 : 1}, 1) translateZ(0)`;

      if (isHovering || Math.abs(currentRotateX) > 0.05 || Math.abs(currentRotateY) > 0.05) {
        rafId = requestAnimationFrame(renderTilt);
      } else {
        chassis.style.transform = 'perspective(1200px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1) translateZ(0)';
        rafId = null;
      }
    }

    wrapper.addEventListener('mousemove', (e) => {
      isHovering = true;
      const rect = wrapper.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const normX = (x / rect.width) * 2 - 1;
      const normY = (y / rect.height) * 2 - 1;

      targetRotateY = normX * 10;
      targetRotateX = -normY * 8;

      if (!rafId) rafId = requestAnimationFrame(renderTilt);
    }, { passive: true });

    wrapper.addEventListener('mouseleave', () => {
      isHovering = false;
      targetRotateX = 0;
      targetRotateY = 0;
      if (!rafId) rafId = requestAnimationFrame(renderTilt);
    });
  })();

  // ---- 7. INTERACTIVE 7-STAGE PIPELINE VISUALIZER ----
  (function initPipelineVisualizer() {
    const stageButtons = document.querySelectorAll('.pipeline-stage-btn');
    const logDisplay = document.getElementById('pipeline-log-display');
    if (!stageButtons.length || !logDisplay) return;

    const stageData = {
      '1': {
        meta: '[Unit: GitHubWorker (15%)] Status: OK · Octokit Bridge',
        content: 'Fetches PR metadata, commits, changed files via Octokit API. Emits PR author & labels payload.'
      },
      '2': {
        meta: '[Unit: GitWorker (40%)] Status: OK · simple-git Bridge',
        content: 'Clones/Fetches target branch (+refs/pull/PR_NUMBER/head:refs/heads/branchName) into local workspace directory.'
      },
      '3': {
        meta: '[Unit: CIWorker (55%)] Status: OK · Octokit Check Runs',
        content: 'Aggregates combined commit statuses (getCombinedStatusForRef) and check runs (listForRef). Status: passed.'
      },
      '4': {
        meta: '[Unit: MergeWorker (70%)] Status: OK · Merge Conflict Detector',
        content: 'Validates branch mergeability state (mergeable: true, mergeable_state: clean). Zero conflicts with base branch.'
      },
      '5': {
        meta: '[Unit: DCOWorker (80%)] Status: OK · Commit Log Regex Scanner',
        content: 'Parses origin/main..prBranch commit logs for Signed-off-by: author <email>. 100% DCO compliance confirmed.'
      },
      '6': {
        meta: '[Unit: DiscussionWorker (90%)] Status: OK · Thread Aggregator',
        content: 'Parses issue comments, reviews, inline comments. Synthesizes unresolved conversations and requested changes.'
      },
      '7': {
        meta: '[Unit: RepositoryContextWorker (95%)] Status: OK · Template Extractor',
        content: 'Extracts README.md, CONTRIBUTING.md, issue/PR markdown templates. Returns Unified JSON Metadata payload.'
      }
    };

    stageButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        stageButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        const stage = btn.dataset.stage;
        const data = stageData[stage] || stageData['1'];

        logDisplay.style.opacity = '0';
        setTimeout(() => {
          logDisplay.innerHTML = `
            <div class="log-meta">${data.meta}</div>
            <div>${data.content}</div>
          `;
          logDisplay.style.opacity = '1';
        }, 100);
      });
    });
  })();

  // ---- 8. LIVE AI STREAM SIMULATOR ----
  (function initAIStreamer() {
    const container = document.getElementById('ai-stream-logs');
    if (!container) return;

    const streamEvents = [
      { type: 'warn', tag: 'MEDIUM', text: 'packages/github/src/index.ts:42 — Add Octokit rate-limit retry handler' },
      { type: 'info', tag: 'INFO', text: 'packages/database/src/index.ts:18 — SQLite table migrations verified' },
      { type: 'crit', tag: 'HIGH', text: 'apps/desktop/src/preload.ts:14 — Validate IPC channel inputs with Zod' },
      { type: 'info', tag: 'INFO', text: 'packages/shared/src/index.ts — Zod pull request schema validated' },
      { type: 'warn', tag: 'LOW', text: 'packages/ui/src/store.ts:88 — Memoize repository selector hook' }
    ];

    let eventIndex = 2;
    setInterval(() => {
      const item = streamEvents[eventIndex % streamEvents.length];
      eventIndex++;

      const row = document.createElement('div');
      row.className = 'finding-row';
      row.style.opacity = '0';
      row.style.transform = 'translateY(6px)';
      row.style.transition = 'all 0.3s var(--ease-spring)';
      row.innerHTML = `
        <span class="finding-tag ${item.type}">${item.tag}</span>
        <span>${item.text}</span>
      `;

      container.appendChild(row);
      if (container.children.length > 3) {
        container.removeChild(container.firstChild);
      }

      requestAnimationFrame(() => {
        row.style.opacity = '1';
        row.style.transform = 'translateY(0)';
      });
    }, 5000);
  })();

  // ---- 9. INTERACTIVE 4-STEP WORKFLOW TABS ----
  (function initWorkflowTabs() {
    const stepCards = document.querySelectorAll('.wf-step-card');
    const panes = document.querySelectorAll('.wf-preview-pane');
    if (!stepCards.length) return;

    let currentWf = 1;
    let autoAdvanceTimer;

    function setStep(wfIndex) {
      stepCards.forEach(card => {
        card.classList.toggle('active', parseInt(card.dataset.wf) === wfIndex);
      });
      panes.forEach(pane => {
        pane.classList.toggle('active', pane.id === `wf-pane-${wfIndex}`);
      });
      currentWf = wfIndex;
    }

    stepCards.forEach(card => {
      card.addEventListener('click', () => {
        clearInterval(autoAdvanceTimer);
        const wf = parseInt(card.dataset.wf);
        setStep(wf);
      });
    });

    const container = document.getElementById('how-it-works');
    function startAutoTimer() {
      autoAdvanceTimer = setInterval(() => {
        const next = (currentWf % 4) + 1;
        setStep(next);
      }, 7000);
    }
    startAutoTimer();

    container?.addEventListener('mouseenter', () => clearInterval(autoAdvanceTimer));
    container?.addEventListener('mouseleave', () => startAutoTimer());
  })();

  // ---- 10. PRODUCT TOUR SCREENSHOTS CAROUSEL ----
  (function initProductTour() {
    const tabs = document.querySelectorAll('.tour-tab-btn');
    const slides = document.querySelectorAll('.tour-slide');
    const titleEl = document.getElementById('tour-frame-title');
    const prevBtn = document.getElementById('tour-prev-btn');
    const nextBtn = document.getElementById('tour-next-btn');

    if (!tabs.length || !slides.length) return;

    const titles = [
      'Cabin — Dashboard Overview',
      'Cabin — Review Queue & Assigned PRs',
      'Cabin — Review History & SQLite Audit'
    ];

    let currentSlide = 0;

    function goToSlide(idx) {
      slides[currentSlide].classList.remove('active');
      tabs[currentSlide].classList.remove('active');

      currentSlide = (idx + slides.length) % slides.length;

      slides[currentSlide].classList.add('active');
      tabs[currentSlide].classList.add('active');
      if (titleEl) titleEl.textContent = titles[currentSlide];
    }

    tabs.forEach(tab => {
      tab.addEventListener('click', () => goToSlide(parseInt(tab.dataset.tab)));
    });

    prevBtn?.addEventListener('click', () => goToSlide(currentSlide - 1));
    nextBtn?.addEventListener('click', () => goToSlide(currentSlide + 1));

    document.addEventListener('keydown', (e) => {
      const sc = document.getElementById('screenshots');
      if (!sc) return;
      const rect = sc.getBoundingClientRect();
      if (rect.top < window.innerHeight && rect.bottom > 0) {
        if (e.key === 'ArrowLeft') goToSlide(currentSlide - 1);
        if (e.key === 'ArrowRight') goToSlide(currentSlide + 1);
      }
    });
  })();

  // ---- 11. ONE-CLICK MONOREPO COMMAND COPY ----
  (function initCopyCommand() {
    const copyBtn = document.getElementById('btn-copy-command');
    const commandEl = document.getElementById('cli-build-command');
    const labelEl = document.getElementById('copy-btn-label');
    if (!copyBtn || !commandEl) return;

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(commandEl.textContent.trim());
        if (labelEl) labelEl.textContent = 'Copied!';
        copyBtn.style.background = '#ffffff';
        copyBtn.style.color = '#000000';

        setTimeout(() => {
          if (labelEl) labelEl.textContent = 'Copy';
          copyBtn.style.background = '';
          copyBtn.style.color = '';
        }, 2200);
      } catch (err) {
        console.error('Failed to copy command', err);
      }
    });
  })();

  // ---- 12. OS PLATFORM DETECTION & AUTO-HIGHLIGHTING ----
  (function detectOSPlatform() {
    const ua = navigator.userAgent.toLowerCase();
    let platform = 'mac';
    if (ua.includes('win')) platform = 'windows';
    else if (ua.includes('linux')) platform = 'linux';

    const macCard = document.getElementById('dl-card-mac');
    const winCard = document.getElementById('dl-card-win');
    const linuxCard = document.getElementById('dl-card-linux');

    const macBadge = document.getElementById('mac-rec-badge');
    const winBadge = document.getElementById('win-rec-badge');
    const linuxBadge = document.getElementById('linux-rec-badge');

    const heroDownloadText = document.getElementById('hero-download-text');

    [macCard, winCard, linuxCard].forEach(c => c?.classList.remove('recommended'));
    if (macBadge) macBadge.style.display = 'none';
    if (winBadge) winBadge.style.display = 'none';
    if (linuxBadge) linuxBadge.style.display = 'none';

    if (platform === 'windows') {
      winCard?.classList.add('recommended');
      if (winBadge) winBadge.style.display = 'block';
      if (heroDownloadText) heroDownloadText.textContent = 'Download for Windows (.exe)';
    } else if (platform === 'linux') {
      linuxCard?.classList.add('recommended');
      if (linuxBadge) linuxBadge.style.display = 'block';
      if (heroDownloadText) heroDownloadText.textContent = 'Download for Linux (.deb)';
    } else {
      macCard?.classList.add('recommended');
      if (macBadge) macBadge.style.display = 'block';
      if (heroDownloadText) heroDownloadText.textContent = 'Download for macOS (.dmg)';
    }
  })();

  // ---- 13. HIGH-PERFORMANCE DEEP SPACE PARTICLE CONSTELLATION ----
  (function initParticleCanvas() {
    const canvas = document.getElementById('particle-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    let W, H, particles = [];

    function resize() {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    function rand(min, max) { return Math.random() * (max - min) + min; }

    class StarParticle {
      constructor() { this.reset(); }
      reset() {
        this.x = rand(0, W);
        this.y = rand(0, H);
        this.r = rand(0.5, 1.6);
        this.vx = rand(-0.12, 0.12);
        this.vy = rand(-0.08, -0.25);
        this.alpha = rand(0.1, 0.5);
      }
      update() {
        this.x += this.vx;
        this.y += this.vy;
        this.alpha -= 0.0005;
        if (this.y < -10 || this.alpha <= 0) this.reset();
      }
      draw() {
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.max(0, this.alpha).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const count = Math.min(50, Math.floor(window.innerWidth / 28));
    for (let i = 0; i < count; i++) {
      particles.push(new StarParticle());
    }

    function renderLoop() {
      ctx.clearRect(0, 0, W, H);
      for (let i = 0; i < particles.length; i++) {
        particles[i].update();
        particles[i].draw();
      }
      requestAnimationFrame(renderLoop);
    }
    renderLoop();
  })();

  // ---- 13.5. MAGIC UI ANIMATED BEAM DYNAMIC PATH GENERATOR ----
  (function initAnimatedBeams() {
    const svg = document.getElementById('beams-svg-canvas');
    const container = document.getElementById('animated-beam-showcase');
    if (!svg || !container) return;

    const node1 = document.getElementById('beam-node-1'); // GitHub API
    const node2 = document.getElementById('beam-node-2'); // simple-git
    const node3 = document.getElementById('beam-node-3'); // CI / DCO
    const hub   = document.getElementById('beam-hub');    // Cabin Core
    const node4 = document.getElementById('beam-node-4'); // Antigravity AI
    const node5 = document.getElementById('beam-node-5'); // SQLite
    const node6 = document.getElementById('beam-node-6'); // Submit Review

    function getCenter(el, parentRect) {
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left - parentRect.left + rect.width / 2,
        y: rect.top - parentRect.top + rect.height / 2
      };
    }

    function createCurvedPath(p1, p2, curvature = 0) {
      const sx = p1.x;
      const sy = p1.y;
      const ex = p2.x;
      const ey = p2.y;
      const midX = (sx + ex) / 2;
      
      const c1x = midX;
      const c1y = sy + curvature;
      const c2x = midX;
      const c2y = ey - curvature;

      return `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
    }

    function setGradientCoords(gradId, p1, p2) {
      const grad = document.getElementById(gradId);
      if (grad) {
        grad.setAttribute('x1', p1.x.toFixed(1));
        grad.setAttribute('y1', p1.y.toFixed(1));
        grad.setAttribute('x2', p2.x.toFixed(1));
        grad.setAttribute('y2', p2.y.toFixed(1));
      }
    }

    function updateBeams() {
      if (!node1 || !node2 || !node3 || !hub || !node4 || !node5 || !node6) return;
      const containerRect = container.getBoundingClientRect();
      if (containerRect.width === 0 || containerRect.height === 0) return;
      
      svg.setAttribute('viewBox', `0 0 ${containerRect.width} ${containerRect.height}`);

      const p1 = getCenter(node1.querySelector('.beam-icon-box') || node1, containerRect);
      const p2 = getCenter(node2.querySelector('.beam-icon-box') || node2, containerRect);
      const p3 = getCenter(node3.querySelector('.beam-icon-box') || node3, containerRect);
      const ph = getCenter(hub.querySelector('.hub-icon-core') || hub, containerRect);
      const p4 = getCenter(node4.querySelector('.beam-icon-box') || node4, containerRect);
      const p5 = getCenter(node5.querySelector('.beam-icon-box') || node5, containerRect);
      const p6 = getCenter(node6.querySelector('.beam-icon-box') || node6, containerRect);

      // Inward paths (Left inputs -> Center Hub)
      const path1 = createCurvedPath(p1, { x: ph.x, y: ph.y - 6 }, -50);
      const path2 = `M ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${ph.x.toFixed(1)} ${ph.y.toFixed(1)}`;
      const path3 = createCurvedPath(p3, { x: ph.x, y: ph.y + 6 }, 50);

      // Outward paths (Center Hub -> Right outputs)
      const path4 = createCurvedPath({ x: ph.x, y: ph.y - 6 }, p4, -50);
      const path5 = `M ${ph.x.toFixed(1)} ${ph.y.toFixed(1)} L ${p5.x.toFixed(1)} ${p5.y.toFixed(1)}`;
      const path6 = createCurvedPath({ x: ph.x, y: ph.y + 6 }, p6, 50);

      // Set Track Paths
      document.getElementById('track-1')?.setAttribute('d', path1);
      document.getElementById('track-2')?.setAttribute('d', path2);
      document.getElementById('track-3')?.setAttribute('d', path3);
      document.getElementById('track-4')?.setAttribute('d', path4);
      document.getElementById('track-5')?.setAttribute('d', path5);
      document.getElementById('track-6')?.setAttribute('d', path6);

      // Set Animated Beam Paths
      document.getElementById('beam-1')?.setAttribute('d', path1);
      document.getElementById('beam-2')?.setAttribute('d', path2);
      document.getElementById('beam-3')?.setAttribute('d', path3);
      document.getElementById('beam-4')?.setAttribute('d', path4);
      document.getElementById('beam-5')?.setAttribute('d', path5);
      document.getElementById('beam-6')?.setAttribute('d', path6);

      // Set linearGradient coordinates
      setGradientCoords('beam-grad-1', p1, ph);
      setGradientCoords('beam-grad-2', p2, ph);
      setGradientCoords('beam-grad-3', p3, ph);
      setGradientCoords('beam-grad-4', ph, p4);
      setGradientCoords('beam-grad-5', ph, p5);
      setGradientCoords('beam-grad-6', ph, p6);
    }

    requestAnimationFrame(updateBeams);
    setTimeout(updateBeams, 100);
    setTimeout(updateBeams, 400);
    window.addEventListener('resize', updateBeams, { passive: true });
    window.addEventListener('orientationchange', updateBeams, { passive: true });
  })();

  // ---- 14. GSAP ENTRANCE ANIMATIONS ----
  window.addEventListener('load', () => {
    if (typeof gsap === 'undefined') return;

    const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
    tl.from('.hero-pill-badge', { opacity: 0, y: 20, duration: 0.6, delay: 0.1 })
      .from('.hero-title', { opacity: 0, y: 25, duration: 0.8 }, '-=0.3')
      .from('.hero-subtitle', { opacity: 0, y: 20, duration: 0.6 }, '-=0.4')
      .from('.hero-cta-row', { opacity: 0, y: 15, duration: 0.5 }, '-=0.3')
      .from('.hero-proof-pills', { opacity: 0, y: 10, duration: 0.5 }, '-=0.3')
      .from('#hero-3d-wrapper', { opacity: 0, y: 40, duration: 0.9 }, '-=0.4');

    gsap.from('.hero-telemetry-card', {
      opacity: 0,
      scale: 0.85,
      duration: 0.7,
      ease: 'back.out(1.4)',
      stagger: 0.15,
      delay: 1.0
    });

    if (typeof ScrollTrigger !== 'undefined') {
      gsap.from('.spotlight-card', {
        scrollTrigger: {
          trigger: '#features',
          start: 'top 80%'
        },
        opacity: 0,
        y: 35,
        duration: 0.7,
        stagger: 0.1,
        ease: 'power3.out'
      });
    }
  });

});
