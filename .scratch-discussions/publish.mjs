// Usage: node publish.mjs <dir-with-json> [--android] [--batch]
// Creates the Android discussion (android-post.json) and/or posts + closes the
// close-batch.json discussions via `gh api graphql`. Idempotent: skips closed ones.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const doAndroid = process.argv.includes('--android');
const doBatch = process.argv.includes('--batch');
const logPath = path.join(dir, 'publish-log.json');
const log = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : {};
const save = () => writeFileSync(logPath, JSON.stringify(log, null, 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gql(query, vars = {}) {
    const args = ['api', 'graphql', '-f', `query=${query}`];
    for (const [k, v] of Object.entries(vars)) args.push('-F', `${k}=${v}`);
    const out = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1e7 }));
    if (out.errors) throw new Error(JSON.stringify(out.errors));
    return out.data;
}
// -F would try to read @file / parse numbers; pass bodies with -f instead
function gqlRaw(query, strVars, numVars = {}) {
    const args = ['api', 'graphql', '-f', `query=${query}`];
    for (const [k, v] of Object.entries(strVars)) args.push('-f', `${k}=${v}`);
    for (const [k, v] of Object.entries(numVars)) args.push('-F', `${k}=${v}`);
    const out = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1e7 }));
    if (out.errors) throw new Error(JSON.stringify(out.errors));
    return out.data;
}

const repo = gql(`{repository(owner:"4gray",name:"iptvnator"){id discussionCategories(first:25){nodes{id name}}}}`).repository;
const disc = (n) => gqlRaw(`query($n:Int!){repository(owner:"4gray",name:"iptvnator"){discussion(number:$n){id closed url}}}`, {}, { n }).repository.discussion;
const comment = (id, body) => gqlRaw(`mutation($id:ID!,$b:String!){addDiscussionComment(input:{discussionId:$id,body:$b}){comment{url}}}`, { id, b: body }).addDiscussionComment.comment.url;
const close = (id, reason) => gqlRaw(`mutation($id:ID!){closeDiscussion(input:{discussionId:$id,reason:${reason}}){discussion{closed}}}`, { id });

async function handle(n, body, reason) {
    const key = String(n);
    if (log[key]?.done) return console.log(`#${n} already done`);
    const d = disc(n);
    if (reason && d.closed) { log[key] = { done: true, note: 'was closed' }; save(); return console.log(`#${n} was closed, skipped`); }
    const url = log[key]?.comment ?? comment(d.id, body);
    log[key] = { comment: url }; save();
    if (reason) close(d.id, reason);
    log[key] = { comment: url, closed: reason ?? null, done: true }; save();
    console.log(`#${n} ok ${reason ?? 'comment only'}`);
    await sleep(1500);
}

if (doAndroid) {
    const a = JSON.parse(readFileSync(path.join(dir, 'android-post.json'), 'utf8'));
    if (!log.android) {
        const cat = repo.discussionCategories.nodes.find((c) => c.name === a.category);
        const r = gqlRaw(`mutation($r:ID!,$c:ID!,$t:String!,$b:String!){createDiscussion(input:{repositoryId:$r,categoryId:$c,title:$t,body:$b}){discussion{number url}}}`, { r: repo.id, c: cat.id, t: a.title, b: a.body });
        log.android = r.createDiscussion.discussion; save();
    }
    console.log('android', log.android.url);
    for (const rep of a.replies) await handle(rep.n, rep.body.replaceAll('<LINK>', log.android.url), rep.close);
}
if (doBatch) {
    const items = JSON.parse(readFileSync(path.join(dir, process.env.BATCH ?? 'close-batch.json'), 'utf8'));
    for (const it of items) {
        try { await handle(it.n, it.body, it.reason); }
        catch (e) { console.log(`#${it.n} FAILED ${e.message.slice(0, 300)}`); log[String(it.n)] = { ...(log[String(it.n)] ?? {}), error: e.message.slice(0, 300) }; save(); }
    }
}
console.log('done');
