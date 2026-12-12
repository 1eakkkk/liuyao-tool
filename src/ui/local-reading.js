import { getShiYingRelation } from '../core/relations.js';
import { evaluatePlateRules } from '../core/plate-rules.js';
import { plateRuleName } from './plate-rule-view.js';

// Short reading cues, independent of the question and of any AI service.
const themes = new Map(Object.entries({
  乾为天: '主动开创，也要留意用力的分寸',
  天风姤: '突然相遇，先看清彼此的用意',
  天山遁: '适时退让，给自己留出余地',
  天地否: '上下难沟通，先找出阻塞之处',
  风地观: '先观察全局，再决定下一步',
  山地剥: '根基在削弱，先保住重要的部分',
  火地晋: '逐步向前，让成果被人看见',
  火天大有: '手中资源充足，重在善加分配',
  兑为泽: '坦诚交流，让彼此都愿意开口',
  泽水困: '身处困境，先稳住自己的节奏',
  泽地萃: '众人聚集，先明确共同目标',
  泽山咸: '彼此感应，留意对方怎样回应',
  水山蹇: '前路有阻，可以绕行或寻求帮助',
  地山谦: '有实力也给别人留出空间',
  雷山小过: '从细处着手，把小事做稳',
  雷泽归妹: '关系将有变化，先看清角色与时机',
  离为火: '辨明方向，看清自己依靠什么',
  火山旅: '身处陌生环境，先了解当地规矩',
  火风鼎: '整合手头的条件，建立新的做法',
  火水未济: '事情尚未完成，留意收尾的次序',
  山水蒙: '刚开始摸索，适合虚心请教',
  风水涣: '化开隔阂，让分散的人重新凝聚',
  天水讼: '意见有冲突，先厘清争议所在',
  天火同人: '寻找志同道合的人一起做事',
  震为雷: '遇到突变，先稳住再行动',
  雷地豫: '调动大家的热情，提前做好准备',
  雷水解: '紧张有所缓解，趁机解开症结',
  雷风恒: '长期坚持，关键在于能否持续',
  地风升: '从小处积累，一步步向上',
  水风井: '留意长期供人使用的资源如何维护',
  泽风大过: '负担过重，看看哪里需要分担',
  泽雷随: '顺应形势，也要看清跟随的方向',
  巽为风: '以柔和的方式逐步施加影响',
  风天小畜: '积蓄尚少，先把条件一点点备齐',
  风火家人: '理顺内部关系，明确各自责任',
  风雷益: '互相增益，看看付出能帮助谁',
  天雷无妄: '依照实情行事，少些主观猜测',
  火雷噬嗑: '正面处理挡在中间的障碍',
  山雷颐: '关注日常滋养，也留心言语',
  山风蛊: '清理积弊，从旧问题的根源着手',
  坎为水: '难处接连出现，每一步都要走稳',
  水泽节: '给时间和资源设下适当的界限',
  水雷屯: '起步时头绪多，先把基础理顺',
  水火既济: '事情初步完成，仍需维护平衡',
  泽火革: '旧办法需要改变，留意调整时机',
  雷火丰: '事情正盛，也要为后续留有余地',
  地火明夷: '环境不利于表达，先保护自己',
  地水师: '组织众人行动，需要分工与纪律',
  艮为山: '懂得适时停下，看清行动边界',
  山火贲: '修饰外表的同时保留实质',
  山天大畜: '积累实力，等待合适的施展时机',
  山泽损: '适当做减法，想清楚取舍',
  火泽睽: '彼此看法不同，从小处寻找共识',
  天泽履: '谨慎迈步，留意规矩和分寸',
  风泽中孚: '建立信任，让言行互相印证',
  风山渐: '循序渐进，给每一步足够时间',
  坤为地: '顺势承接，把已有的安排落实',
  地雷复: '回到起点，重新找回方向',
  地泽临: '主动走近，了解眼前的实际需要',
  地天泰: '上下沟通顺畅，重在维持往来',
  雷天大壮: '力量充足，留意怎样克制使用',
  泽天夬: '面对分歧，需要明确表态',
  水天需: '条件还在形成，等待时做好准备',
  水地比: '寻找可靠的伙伴，建立互助关系',
}));

const relationships = {
  世生应: '从五行看，自己这一方在给对方支持',
  应生世: '从五行看，对方或环境在给自己支持',
  世克应: '从五行看，自己这一方对对方有约束',
  应克世: '从五行看，对方或环境对自己有约束',
  世应比和: '双方五行相同，可以从共同点看起',
};

const names = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const position = line => names[line.position - 1];

export function localReading(cast) {
  const { lines, hexagram } = cast;
  const primary = hexagram.primary.name;
  const changed = hexagram.changed?.name;
  const moving = lines.filter(line => line.moving === true);
  const summary = [];
  if (themes.has(primary)) summary.push('本卦“' + primary + '”提醒你，' + themes.get(primary) + '。');
  if (moving.length) {
    summary.push('有 ' + moving.length + ' 条动爻（' + moving.map(position).join('、') + '）。');
    if (themes.has(changed)) summary.push('再看变卦“' + changed + '”，' + themes.get(changed) + '。');
  } else if (lines.every(line => line.moving === false)) {
    summary.push('六条爻都没有变，这是静卦，先看本卦。');
  }
  const shi = lines.find(line => line.is_shi);
  const ying = lines.find(line => line.is_ying);
  const relation = getShiYingRelation(shi?.element, ying?.element);
  const pair = relation ? position(shi) + '为世，' + position(ying) + '为应。' +
    relationships[relation] + '（' + relation + '）。' : '';
  const facts = evaluatePlateRules(cast).lines;
  const notes = [];
  for (const line of lines) {
    const tags = facts.filter(f => f.position === line.position).map(f => plateRuleName(f.code));
    if (line.is_kongwang) tags.push('旬空');
    if (!line.moving && !tags.length) continue;
    const change = line.moving ? (line.yin_yang === 'yang' ? '阳变阴' : '阴变阳') : '';
    notes.push(position(line) + ' · ' + [change, ...tags].filter(Boolean).join('、'));
  }
  return { summary: summary.join(''), pair, notes };
}

export function renderLocalReading(cast) {
  const root = document.getElementById('localReading');
  const { summary, pair, notes } = localReading(cast);
  root.querySelector('[data-overview]').textContent = summary;
  root.querySelector('[data-pair]').textContent = pair;
  root.querySelector('[data-notes]').replaceChildren(...notes.map(note => {
    const item = document.createElement('li');
    item.textContent = note;
    return item;
  }));
  root.querySelector('[data-lines]').hidden = !pair && !notes.length;
  for (const details of root.querySelectorAll('details')) details.open = false;
}
