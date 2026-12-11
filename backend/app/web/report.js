import { apiJson, el, ensureTrailingSlash, formatShortDate, showError } from './api.js';

const MODE_LABELS = {
  full: '全流程综合面试',
  specialized: '专项模拟面试',
};

function renderBulletCard(title, items) {
  const card = el('section', 'iv-card');
  const head = el('header', 'iv-card-head');
  head.appendChild(el('h2', '', title));
  card.appendChild(head);
  if (!items || !items.length) {
    card.appendChild(el('p', 'iv-qa-block', '暂无内容'));
    return card;
  }
  const ul = el('ul', 'iv-list');
  for (const item of items) {
    ul.appendChild(el('li', '', String(item)));
  }
  card.appendChild(ul);
  return card;
}

function renderQuestionCard(item, idx) {
  const box = el('article', 'iv-qa-item');
  const head = el('header', 'iv-qa-head');
  head.appendChild(el('span', 'iv-qa-title', `${idx + 1}. ${item.topic || '面试问答'}`));
  const scoreVal = item.score !== null && item.score !== undefined ? `${item.score} / 10 分` : '未评分';
  head.appendChild(el('span', 'iv-chip iv-chip-accent', scoreVal));
  box.appendChild(head);
  box.appendChild(el('p', 'iv-qa-block', `问题：${item.question || ''}`));
  const ans = Array.isArray(item.my_answers) ? item.my_answers.join('\n') : String(item.answer || '');
  box.appendChild(el('p', 'iv-qa-block', `回答：${ans || '（未作答）'}`));
  if (item.feedback) box.appendChild(el('p', 'iv-qa-block', `点评：${item.feedback}`));
  if (item.reference_answer) box.appendChild(el('p', 'iv-qa-block', `参考要点：${item.reference_answer}`));
  return box;
}

function renderHero(data) {
  const report = data.report || {};
  const hero = el('section', 'iv-card');
  const grid = el('section', 'iv-report-hero');
  const scoreBox = el('aside', 'iv-score-box');
  const score = report.overall_score;
  scoreBox.appendChild(el('span', 'iv-score-num', score !== null && score !== undefined ? String(score) : '--'));
  scoreBox.appendChild(el('span', 'iv-score-unit', '综合评分'));

  const right = el('section', 'iv-stack');
  const head = el('header', 'iv-card-head');
  head.appendChild(el('h2', '', MODE_LABELS[data.mode] || '模拟面试报告'));
  head.appendChild(el('span', 'iv-chip', formatShortDate(data.created_at)));
  right.appendChild(head);
  right.appendChild(el('p', 'iv-qa-block', report.summary || '本次面试已完成。'));

  const dims = el('section', 'iv-dims');
  for (const [k, v] of Object.entries(report.dimension_scores || {})) {
    dims.appendChild(el('span', 'iv-chip', `${k}：${v}`));
  }
  if (dims.childElementCount) right.appendChild(dims);
  grid.append(scoreBox, right);
  hero.appendChild(grid);
  return hero;
}

function renderEmpty(message) {
  const root = document.getElementById('iv-report-root');
  root.textContent = '';
  const card = el('section', 'iv-card');
  const head = el('header', 'iv-card-head');
  head.appendChild(el('h2', '', message));
  card.appendChild(head);
  card.appendChild(Object.assign(el('a', 'iv-btn iv-btn-primary iv-btn-lg', '返回开始页'), { href: './' }));
  root.appendChild(card);
}

async function init() {
  if (ensureTrailingSlash()) return;
  const id = Number(new URLSearchParams(window.location.search).get('id') || '0');
  const statusChip = document.getElementById('iv-report-status');
  if (!id) {
    statusChip.textContent = '未指定场次';
    renderEmpty('请选择一场已完成的面试查看报告');
    return;
  }
  try {
    const data = await apiJson(`api/interview/session/${id}/report`);
    const report = data.report || {};
    statusChip.textContent = report.generation_status === 'fallback' ? '基础记录' : '已生成';
    const root = document.getElementById('iv-report-root');
    root.textContent = '';
    root.appendChild(renderHero(data));

    const cols = el('section', 'iv-two-col');
    cols.appendChild(renderBulletCard('亮点表现', report.strengths));
    cols.appendChild(renderBulletCard('改进建议', [...(report.weaknesses || []), ...(report.suggestions || [])]));
    root.appendChild(cols);

    const qaCard = el('section', 'iv-card');
    const qaHead = el('header', 'iv-card-head');
    qaHead.appendChild(el('h2', '', '逐题复盘'));
    qaHead.appendChild(el('span', 'iv-chip', `${(report.per_question || []).length} 题`));
    qaCard.appendChild(qaHead);
    const items = report.per_question || [];
    if (!items.length) {
      qaCard.appendChild(el('p', 'iv-empty', '暂无分题记录'));
    } else {
      items.forEach((item, idx) => qaCard.appendChild(renderQuestionCard(item, idx)));
    }
    root.appendChild(qaCard);
  } catch (err) {
    statusChip.textContent = '未就绪';
    renderEmpty(err.message || '报告尚未生成');
    showError(err.message);
  }
}

init();
