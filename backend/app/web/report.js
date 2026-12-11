import { apiJson, backHref, el, ensureTrailingSlash, showError, versionParam } from './api.js';

const MODE_LABELS = {
  full: '全流程综合面试',
  specialized: '专项模拟面试',
};

function renderBulletBlock(title, items) {
  const block = el('section', 'iv-block');
  block.appendChild(el('h2', 'iv-h2', title));
  if (!items || !items.length) {
    block.appendChild(el('p', 'iv-empty', '暂无内容'));
    return block;
  }
  const ul = el('ul', 'iv-list');
  for (const item of items) {
    ul.appendChild(el('li', '', String(item)));
  }
  block.appendChild(ul);
  return block;
}

function renderQuestion(item, idx) {
  const box = el('article', 'iv-qa-item');
  const head = el('header', 'iv-qa-head');
  head.appendChild(el('span', 'iv-qa-title', `${idx + 1}. ${item.topic || '面试问答'}`));
  const hasScore = item.score !== null && item.score !== undefined;
  head.appendChild(el('span', 'iv-qa-score', hasScore ? `${item.score} / 10 分` : '未评分'));
  box.appendChild(head);
  box.appendChild(el('p', 'iv-qa-block', `问题：${item.question || ''}`));
  const ans = Array.isArray(item.my_answers) ? item.my_answers.join('\n') : String(item.answer || '');
  box.appendChild(el('p', 'iv-qa-block', `回答：${ans || '（未作答）'}`));
  if (item.feedback) box.appendChild(el('p', 'iv-qa-block', `点评：${item.feedback}`));
  if (item.reference_answer) box.appendChild(el('p', 'iv-qa-block', `参考要点：${item.reference_answer}`));
  return box;
}

function renderDims(dimensionScores) {
  const ul = el('ul', 'iv-dims');
  for (const [name, value] of Object.entries(dimensionScores || {})) {
    const li = el('li', 'iv-dim');
    li.appendChild(el('span', 'iv-dim-name', String(name)));
    li.appendChild(el('span', 'iv-dim-value', String(value)));
    ul.appendChild(li);
  }
  return ul;
}

function renderHero(data) {
  const report = data.report || {};
  const block = el('section', 'iv-block');
  const scoreBox = el('section', 'iv-score');
  const score = report.overall_score;
  scoreBox.appendChild(el('span', 'iv-score-num', score !== null && score !== undefined ? String(score) : '--'));
  scoreBox.appendChild(el('span', 'iv-score-unit', '综合评分'));
  block.appendChild(scoreBox);
  block.appendChild(el('p', 'iv-qa-block', report.summary || '本次面试已完成。'));
  const dims = renderDims(report.dimension_scores);
  if (dims.childElementCount) block.appendChild(dims);
  return block;
}

function renderEmpty(message) {
  const root = document.getElementById('iv-report-root');
  root.textContent = '';
  const block = el('section', 'iv-block');
  block.appendChild(el('p', 'iv-empty', message));
  block.appendChild(Object.assign(el('a', 'iv-btn iv-btn-primary', '返回'), { href: backHref(versionParam()) }));
  root.appendChild(block);
}

async function init() {
  if (ensureTrailingSlash()) return;
  for (const link of document.querySelectorAll('[data-back]')) {
    link.href = backHref(versionParam());
  }
  const id = Number(new URLSearchParams(window.location.search).get('id') || '0');
  if (!id) {
    renderEmpty('请选择一场已完成的面试查看报告');
    return;
  }
  try {
    const data = await apiJson(`api/interview/session/${id}/report`);
    const report = data.report || {};
    const title = document.getElementById('iv-report-title');
    if (title) title.textContent = MODE_LABELS[data.mode] || '面试报告';
    const root = document.getElementById('iv-report-root');
    root.textContent = '';
    root.appendChild(renderHero(data));
    root.appendChild(renderBulletBlock('亮点表现', report.strengths));
    root.appendChild(renderBulletBlock('改进建议', [...(report.weaknesses || []), ...(report.suggestions || [])]));

    const qaBlock = el('section', 'iv-block');
    qaBlock.appendChild(el('h2', 'iv-h2', '逐题复盘'));
    const items = report.per_question || [];
    if (!items.length) {
      qaBlock.appendChild(el('p', 'iv-empty', '暂无分题记录'));
    } else {
      items.forEach((item, idx) => qaBlock.appendChild(renderQuestion(item, idx)));
    }
    root.appendChild(qaBlock);
  } catch (err) {
    renderEmpty(err.message || '报告尚未生成');
    showError(err.message);
  }
}

init();
