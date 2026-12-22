import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { api, seed } from './helpers.js';
import { recordStat } from '../src/stats.js';

beforeEach(seed);

describe('статистика', () => {
  it('лічильники, помилки, унікальні люди — у формі дешборду', async () => {
    await recordStat(env, 'getInitData', 'luba@ubchurch.lviv.ua', null, { ok: true }, 120);
    await recordStat(env, 'submitExpenses', 'luba@ubchurch.lviv.ua', null, { ok: true }, 900);
    await recordStat(env, 'submitExpenses', 'helper@ubchurch.lviv.ua', new Error('x'), { ok: false, error: 'Сталася помилка' }, 300);
    await recordStat(env, '', '', Object.assign(new Error('bad'), { auth: true }), { ok: false }, 20);
    await env.DB.prepare("INSERT INTO sessions (hash, email, exp) VALUES ('h1', 'luba@ubchurch.lviv.ua', ?)").bind(Date.now() + 1e6).run();
    const st = (await api('admin@ubchurch.lviv.ua', 'adminStats')).result;
    const td = st.days[st.days.length - 1];
    expect(td).toMatchObject({ n: 4, e: 1, a: 1, x: 900, users: 1, avg: Math.round(1340 / 4) });
    expect(st.days).toHaveLength(60);
    expect(st.errors[0]).toMatchObject({ fn: 'submitExpenses', m: 'Сталася помилка' });
    expect(st.fnWeek).toMatchObject({ getInitData: 1, submitExpenses: 2, '—': 1 });
    const luba = st.people.find(p => p.email === 'luba@ubchurch.lviv.ua');
    expect(luba).toMatchObject({ devices: 1, church: true });
    expect(luba.ministries.sort()).toEqual(['Дитячий клуб', 'Діти з інвалідністю'].sort());
    expect(st.people.some(p => p.email === 'admin@ubchurch.lviv.ua')).toBe(true);
    await recordStat(env, 'submitExpenses', 'luba@ubchurch.lviv.ua', null, { ok: true, result: { results: [{ id: 'a' }, { error: 'Оберіть категорію зі списку.' }] } }, 50);
    const st2 = (await api('admin@ubchurch.lviv.ua', 'adminStats')).result;
    expect(st2.days[st2.days.length - 1].e).toBe(2); // відхилена картка — теж помилка
    expect(st2.errors.map(x => x.m)).toContain('Оберіть категорію зі списку.');
    const hashes = await env.DB.prepare('SELECT hash FROM stat_users').all();
    expect(JSON.stringify(hashes.results)).not.toContain('@'); // пошти не зберігаються
  });

  it('сторінка сповіщає про збій: без пошти, видно адмінові, не більше ліміту', async () => {
    const L = 'luba@ubchurch.lviv.ua', A = 'admin@ubchurch.lviv.ua';
    await api(L, 'reportClient', 'hidden-send', { w: 375, ver: 'версія 1' });
    await api(L, 'reportClient', 'bug', { detail: `x is not defined ${L}` });
    expect((await api(L, 'reportClient', 'вигадане')).result).toEqual({ ok: false });
    let is;
    for (let i = 0; i < 50; i++) { is = (await api(A, 'adminIssues')).result; if (is.n === 2) break; await new Promise(r => setTimeout(r, 20)); }
    expect(is.n).toBe(2);
    const all = (await env.DB.prepare('SELECT m FROM stat_errors').all()).results.map(r => r.m);
    expect(all).toContain('Картку заповнено, але кнопки «Надіслати» не видно · 375 px · версія 1');
    expect(all).toContain('Збій сторінки: x is not defined …');
    expect((await api(A, 'adminIssues', is.lastAt)).result.n).toBe(0);
    expect((await api(L, 'adminIssues')).error).toBe('Немає доступу адміністратора.');
    await env.DB.batch(Array.from({ length: 20 }, () => env.DB.prepare("INSERT INTO stat_errors (at, fn, m) VALUES (?, 'reportClient', 'x')").bind(Date.now())));
    expect((await api(L, 'reportClient', 'hidden-send', {})).result.logged).toBeUndefined();
  });
});
