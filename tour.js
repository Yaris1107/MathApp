(() => {
  let active = false;
  let steps = [];
  let index = 0;
  let ringEl = null;
  let cardEl = null;
  let cleanupListener = null;

  const isEn = () => window.currentLang === 'en';
  const t = (vi, en) => (isEn() ? en : vi);

  function isVisible(el) {
    if (!el || el.hidden) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  }

  function buildSteps() {
    const list = [
      {
        id: 'welcome',
        selector: '.app-topbar-brand',
        requireAction: false,
        title: () => t('Chào mừng đến với MathApp!', 'Welcome to MathApp!'),
        body: () => t(
          'Hướng dẫn tương tác này sẽ đưa bạn đi qua từng khu vực chức năng của trang web. Ở các bước thực hành, bạn chỉ cần <strong>bấm hoặc thao tác trực tiếp</strong> vào vùng được tô sáng để tự động chuyển sang bước tiếp theo.',
          'This interactive walkthrough guides you through every feature of the platform. For hands-on steps, simply <strong>click or interact</strong> with the highlighted area to advance automatically.'
        )
      },
      {
        id: 'education-level',
        selector: '.education-level-bar',
        requireAction: true,
        eventType: 'click',
        actionSelector: '.education-level-button:not([hidden]), #educationLevelSelect',
        title: () => t('1. Chọn Cấp học', '1. Select Education Level'),
        body: () => t(
          'Thanh này giúp chuyển đổi giữa <strong>Trung học cơ sở</strong> (10 chuyên), <strong>Trung học phổ thông</strong> (VMO/TST/Olympic) và <strong>Đại học</strong>. Hãy bấm chọn một cấp học bất kỳ trên thanh này.',
          'Switch between <strong>Lower Secondary</strong>, <strong>Upper Secondary</strong>, and <strong>University</strong>. Click any education level button to continue.'
        ),
        hint: () => t('Hãy bấm vào một nút cấp học (THCS / THPT / Đại học) đang tô sáng.', 'Click one of the highlighted education level buttons.')
      },
      {
        id: 'module-nav',
        selector: '#moduleNavigationToggle, #moduleNavigation',
        requireAction: true,
        eventType: 'click',
        actionSelector: '#moduleNavigation .tab-btn:not([hidden]), #moduleNavigationToggle',
        title: () => t('2. Thanh điều hướng Mô-đun', '2. Module Navigation'),
        body: () => t(
          'Mỗi cấp học có các kho tài liệu và ngân hàng đề riêng (Kiến thức 10 chuyên, Đề 10 chuyên, VMO, TST, Sách học...). Hãy bấm chọn một mục bất kỳ.',
          'Each level contains its own materials and exam banks. Click any module tab to explore it.'
        ),
        hint: () => t('Hãy bấm chọn một tab chuyên mục bất kỳ.', 'Click any module tab to proceed.')
      },
      {
        id: 'sidebar-toc',
        selector: '#mainSidebar',
        requireAction: false,
        title: () => t('3. Mục lục điều hướng (Sidebar)', '3. Table of Contents (Sidebar)'),
        body: () => t(
          'Cột bên trái hiển thị mục lục chi tiết của mô-đun đang mở:<ul><li>Ở mục <strong>Kiến thức</strong>: liệt kê từng Chương và Tiểu mục.</li><li>Ở mục <strong>Kho đề</strong>: liệt kê theo Tỉnh/Thành, Năm thi hoặc Lớp.</li></ul>',
          'The left sidebar shows the detailed index of the active module: chapters & sections for study materials, or provinces/years for exam banks.'
        )
      },
      {
        id: 'search-box',
        selector: '#searchInput',
        requireAction: true,
        eventType: 'input',
        actionSelector: '#searchInput',
        title: () => t('4. Tìm kiếm nhanh toàn trang', '4. Quick Search'),
        body: () => t(
          'Nhập từ khóa (ví dụ: <code>Dirichlet</code>, <code>Vi-ét</code>, <code>Đà Nẵng</code>) để lọc nhanh bài toán, định lý hoặc đề thi. Hãy thử gõ ít nhất 1 ký tự vào ô tìm kiếm.',
          'Type any keyword (e.g. <code>Dirichlet</code>, <code>Cauchy</code>) to filter problems and theorems. Type at least 1 character to continue.'
        ),
        hint: () => t('Hãy gõ vào ô tìm kiếm đang được tô sáng.', 'Type into the highlighted search box.')
      },
      {
        id: 'ai-suite',
        selector: '.tab-pane.active',
        requireAction: false,
        title: () => t('5. Bộ công cụ Gia sư AI & Split View', '5. AI Tutor Suite & Split View'),
        body: () => t(
          'Khi mở bất kỳ bài toán nào, bạn có đầy đủ các trợ lý AI chuyên sâu:<ul><li><strong>AI Hướng dẫn giải:</strong> Truy xuất lời giải mẫu chuẩn hóa (RAG 2 tầng) + tự động dựng hình SVG.</li><li><strong>Gia sư Socratic &amp; Decomposer:</strong> Chia đôi màn hình — giữ cố định <em>Đề bài</em> bên trái, gợi mở từng bước bên phải.</li><li><strong>AI Red Team, Math DNA &amp; Hỏi đáp:</strong> Chia đôi màn hình — giữ cố định <em>Lời giải</em> bên trái để phản biện &amp; phân tích kỹ thuật.</li><li><strong>Chấm điểm 5.0/5.0:</strong> Bài giải đạt điểm tối đa được lưu làm lời giải mẫu.</li></ul>',
          'Every problem includes specialized AI tools: AI Solution Guide (2-stage RAG + SVG diagrams), Split-View Socratic Tutor &amp; Problem Decomposer, AI Red Team, Math DNA, Solution Chat, and 5.0/5.0 model-solution contributions.'
        )
      },
      {
        id: 'support-tab',
        selector: '#tab-btn-support',
        requireAction: true,
        eventType: 'click',
        actionSelector: '#tab-btn-support',
        title: () => t('6. Hỗ trợ giải toán & OCR từ ảnh', '6. Math Support & Image OCR'),
        body: () => t(
          'Tại đây bạn có thể chụp hoặc tải ảnh đề bài lên để AI nhận diện (OCR), lưu thành bài toán cá nhân, phân loại chuyên đề và dùng toàn bộ công cụ AI. Hãy bấm vào tab <strong>🧩 Hỗ trợ giải toán</strong>.',
          'Upload problem images for AI OCR, save personal problems, and run all AI tools. Click <strong>🧩 Problem-solving support</strong> to continue.'
        ),
        hint: () => t('Hãy bấm vào nút "🧩 Hỗ trợ giải toán".', 'Click the "🧩 Problem-solving support" tab.')
      },
      {
        id: 'coach-tab',
        selector: '#tab-btn-coach',
        requireAction: true,
        eventType: 'click',
        actionSelector: '#tab-btn-coach',
        title: () => t('7. AI Coach — Luyện tập tương tác', '7. AI Coach — Interactive Practice'),
        body: () => t(
          '<strong>AI Coach</strong> giúp bạn luyện tập theo ma trận kỹ năng, hỏi đáp gợi mở theo phương pháp Socratic và lập kế hoạch ôn thi. Hãy bấm vào tab <strong>🧠 AI Coach</strong>.',
          '<strong>AI Coach</strong> offers skill-matrix practice, Socratic coaching, and study planning. Click <strong>🧠 AI Coach</strong> to continue.'
        ),
        hint: () => t('Hãy bấm vào nút "🧠 AI Coach".', 'Click the "🧠 AI Coach" tab.')
      },
      {
        id: 'lang-switch',
        selector: '#mainLangSwitcher',
        requireAction: true,
        eventType: 'click',
        actionSelector: '#mainLangSwitcher .lang-switch-btn',
        title: () => t('8. Chuyển đổi Song ngữ Việt – Anh', '8. Bilingual VI / EN Switcher'),
        body: () => t(
          'Toàn bộ giao diện, mục lục và bài toán có thể chuyển đổi nhanh giữa Tiếng Việt và Tiếng Anh. Hãy bấm thử nút <strong>🇻🇳 VI</strong> hoặc <strong>🇬🇧 EN</strong>.',
          'Switch the entire interface and content between Vietnamese and English. Click <strong>🇻🇳 VI</strong> or <strong>🇬🇧 EN</strong> to continue.'
        ),
        hint: () => t('Hãy bấm vào nút ngôn ngữ VI hoặc EN.', 'Click the VI or EN language button.')
      },
      {
        id: 'account-finish',
        selector: '#userAuthBar, #accountMenuToggle',
        requireAction: false,
        title: () => t('9. Tài khoản, Phân quyền & Bảo mật', '9. Account, Permissions & Security'),
        body: () => t(
          'Khu vực tài khoản hiển thị vai trò của bạn (Admin / Giáo viên / Học sinh), quản lý kho dữ liệu (nếu có quyền) và nút Đăng xuất. Hệ thống tự động bảo vệ và đăng xuất sau 30 phút không hoạt động.<br><br>🎉 <strong>Chúc bạn ôn luyện hiệu quả cùng MathApp!</strong>',
          'Your account bar shows your role, Data Hub (for teachers/admins), and Sign Out. Sessions auto-lock after 30 minutes of inactivity.<br><br>🎉 <strong>Enjoy studying with MathApp!</strong>'
        )
      }
    ];

    return list.filter(step => {
      const target = resolveTarget(step.selector);
      return Boolean(target);
    });
  }

  function resolveTarget(selector) {
    if (!selector) return null;
    const parts = selector.split(',').map(s => s.trim());
    for (const sel of parts) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function clearStepListener() {
    if (cleanupListener) {
      cleanupListener();
      cleanupListener = null;
    }
  }

  function positionElements(target) {
    if (!ringEl || !cardEl || !target) return;
    const rect = target.getBoundingClientRect();
    const pad = 6;
    const top = Math.max(4, rect.top - pad);
    const left = Math.max(4, rect.left - pad);
    const width = Math.min(window.innerWidth - 8, rect.width + pad * 2);
    const height = Math.min(window.innerHeight - 8, rect.height + pad * 2);

    ringEl.style.top = `${top}px`;
    ringEl.style.left = `${left}px`;
    ringEl.style.width = `${Math.max(24, width)}px`;
    ringEl.style.height = `${Math.max(24, height)}px`;

    const cardW = Math.min(400, window.innerWidth - 24);
    const cardH = cardEl.offsetHeight || 240;
    let cardTop = rect.bottom + 14;
    if (cardTop + cardH > window.innerHeight - 12) {
      cardTop = Math.max(12, rect.top - cardH - 14);
    }
    let cardLeft = Math.max(12, Math.min(rect.left, window.innerWidth - cardW - 12));

    cardEl.style.top = `${cardTop}px`;
    cardEl.style.left = `${cardLeft}px`;
  }

  function renderStep() {
    clearStepListener();
    if (!active || index < 0 || index >= steps.length) {
      stop();
      return;
    }
    const step = steps[index];
    const target = resolveTarget(step.selector) || document.body;
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center', inline: 'nearest' });

    const pct = Math.round(((index + 1) / steps.length) * 100);
    const isLast = index === steps.length - 1;

    cardEl.innerHTML = `
      <div class="tour-progress-bar"><div class="tour-progress-fill" style="width:${pct}%"></div></div>
      <div class="tour-header">
        <span class="tour-step-badge">${t('Bước', 'Step')} ${index + 1} / ${steps.length}</span>
        <button type="button" class="tour-close-btn" id="tourCloseBtn" aria-label="${t('Đóng hướng dẫn', 'Close guide')}">✕</button>
      </div>
      <h3 class="tour-title">${step.title()}</h3>
      <div class="tour-body">${step.body()}</div>
      ${step.requireAction ? `<div class="tour-action-hint pending" id="tourActionHint">⏳ ${step.hint()}</div>` : ''}
      <div class="tour-footer">
        <button type="button" class="tour-btn" id="tourPrevBtn" ${index === 0 ? 'disabled' : ''}>← ${t('Quay lại', 'Back')}</button>
        <div style="display:flex;gap:6px;">
          <button type="button" class="tour-btn tour-btn-primary" id="tourNextBtn" ${step.requireAction ? 'disabled' : ''}>
            ${isLast ? t('Hoàn thành ✓', 'Finish ✓') : t('Tiếp theo →', 'Next →')}
          </button>
        </div>
      </div>
    `;

    cardEl.querySelector('#tourCloseBtn').addEventListener('click', stop);
    cardEl.querySelector('#tourPrevBtn').addEventListener('click', () => {
      if (index > 0) { index--; renderStep(); }
    });
    cardEl.querySelector('#tourNextBtn').addEventListener('click', () => {
      if (isLast) stop();
      else { index++; renderStep(); }
    });

    if (step.requireAction && step.actionSelector) {
      const evtName = step.eventType || 'click';
      const onAction = (e) => {
        const matched = e.target?.closest?.(step.actionSelector);
        if (!matched) return;
        if (evtName === 'input' && !String(matched.value || '').trim()) return;
        clearStepListener();
        const hintEl = cardEl?.querySelector('#tourActionHint');
        if (hintEl) {
          hintEl.className = 'tour-action-hint done';
          hintEl.textContent = `✅ ${t('Đã hoàn thành! Đang chuyển bước...', 'Completed! Moving to next step…')}`;
        }
        const nextBtn = cardEl?.querySelector('#tourNextBtn');
        if (nextBtn) nextBtn.disabled = false;
        setTimeout(() => {
          if (!active) return;
          if (index < steps.length - 1) { index++; renderStep(); }
          else stop();
        }, 380);
      };
      document.addEventListener(evtName, onAction, true);
      cleanupListener = () => document.removeEventListener(evtName, onAction, true);
    }

    requestAnimationFrame(() => positionElements(target));
  }

  function onReposition() {
    if (!active || !steps[index]) return;
    const target = resolveTarget(steps[index].selector);
    if (target) positionElements(target);
  }

  function onKeyDown(e) {
    if (active && e.key === 'Escape') stop();
  }

  function start() {
    if (active) stop();
    steps = buildSteps();
    if (!steps.length) return;
    active = true;
    index = 0;

    ringEl = document.createElement('div');
    ringEl.className = 'tour-spotlight-ring';
    ringEl.id = 'tourSpotlightRing';

    cardEl = document.createElement('div');
    cardEl.className = 'tour-tooltip-card';
    cardEl.id = 'tourTooltipCard';
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-modal', 'false');

    document.body.appendChild(ringEl);
    document.body.appendChild(cardEl);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    document.addEventListener('keydown', onKeyDown);
    renderStep();
  }

  function stop() {
    active = false;
    clearStepListener();
    window.removeEventListener('resize', onReposition);
    window.removeEventListener('scroll', onReposition, true);
    document.removeEventListener('keydown', onKeyDown);
    ringEl?.remove();
    cardEl?.remove();
    ringEl = null;
    cardEl = null;
  }

  window.VMOGuideTour = { start, stop, isActive: () => active };
})();
