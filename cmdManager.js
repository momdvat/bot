const fs = require('fs');
const path = require('path');
const { AttachmentBuilder } = require('discord.js');

const RECEIVED_DIR = path.join(__dirname, 'received-files');
const INDEX_FILE = path.join(RECEIVED_DIR, '_index.json');
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readFileIndex() {
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeFileIndex(arr) {
  ensureDir(RECEIVED_DIR);
  fs.writeFileSync(INDEX_FILE, JSON.stringify(arr.slice(-500), null, 2));
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return base || ('file_' + Date.now());
}

function fmtSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(2) + ' MB';
}

function parseMetaComments(code, lang) {
  const meta = {};
  const prefix = lang === 'python' ? '#' : '//';
  const lines = String(code || '').split(/\r?\n/).slice(0, 25);
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith(prefix)) continue;
    const m = t.slice(prefix.length).trim().match(/^@([a-zA-Z0-9_]+)\s*:\s*(.+)$/);
    if (m) meta[m[1].toLowerCase()] = m[2].trim();
  }
  return meta;
}

function extractCodeBlock(text) {
  const m = String(text || '').match(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/);
  if (!m) return null;
  const langTag = (m[1] || '').toLowerCase();
  const language = ['py', 'python'].includes(langTag) ? 'python' : 'javascript';
  return { language, code: m[2] };
}

async function downloadAttachment(att, maxBytes = MAX_UPLOAD_BYTES) {
  if (att.size && att.size > maxBytes) {
    throw new Error(`File "${att.name}" quá lớn (${fmtSize(att.size)}, tối đa ${fmtSize(maxBytes)})`);
  }
  const res = await fetch(att.url);
  if (!res.ok) throw new Error(`Tải "${att.name}" thất bại (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) {
    throw new Error(`File "${att.name}" vượt quá ${fmtSize(maxBytes)}`);
  }
  return buf;
}

function saveReceivedFile(buf, att, msg) {
  ensureDir(RECEIVED_DIR);
  const clean = sanitizeFilename(att.name);
  let savedName = clean;
  let target = path.join(RECEIVED_DIR, savedName);
  if (fs.existsSync(target)) {
    const ext = path.extname(clean);
    const stem = path.basename(clean, ext);
    savedName = `${stem}_${Date.now().toString(36)}${ext}`;
    target = path.join(RECEIVED_DIR, savedName);
  }
  fs.writeFileSync(target, buf);
  const idx = readFileIndex();
  const entry = {
    savedName,
    originalName: att.name || savedName,
    contentType: att.contentType || 'application/octet-stream',
    size: buf.length,
    senderId: msg.author.id,
    senderName: msg.author.username,
    channelId: msg.channelId,
    timestamp: Date.now()
  };
  idx.push(entry);
  writeFileIndex(idx);
  return entry;
}

function listReceivedFiles() {
  ensureDir(RECEIVED_DIR);
  const files = fs.readdirSync(RECEIVED_DIR).filter(f => f !== '_index.json');
  const idx = readFileIndex();
  const map = new Map(idx.map(e => [e.savedName, e]));
  return files.map(f => {
    const stat = fs.statSync(path.join(RECEIVED_DIR, f));
    const meta = map.get(f);
    return {
      savedName: f,
      size: stat.size,
      mtime: stat.mtimeMs,
      contentType: meta?.contentType || '',
      senderName: meta?.senderName || ''
    };
  }).sort((a, b) => b.mtime - a.mtime);
}

function isBotAdmin(msg, db) {
  const uid = msg.author?.id;
  if (!uid) return false;
  const envAdmins = String(process.env.ADMIN_IDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const dbAdmins = Array.isArray(db?.settings?.adminIds) ? db.settings.adminIds : [];
  if (uid === '946662197168341053' || envAdmins.includes(uid) || dbAdmins.includes(uid)) return true;
  if (msg.guild && (msg.guild.ownerId === uid || msg.member?.permissions?.has('Administrator'))) return true;
  return false;
}

async function sendTextOrFile(msg, text, fileName = 'output.txt') {
  const s = String(text ?? '');
  if (s.length <= 1900) {
    return msg.reply({ content: s || '(trống)', allowedMentions: { parse: [] } });
  }
  const att = new AttachmentBuilder(Buffer.from(s, 'utf8'), { name: fileName });
  return msg.reply({ content: `📄 Nội dung dài (${s.length} ký tự), xem trong file đính kèm:`, files: [att], allowedMentions: { parse: [] } });
}

function findScript(db, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  return db.scripts.find(s => s.id.toLowerCase() === q)
    || db.scripts.find(s => s.trigger.toLowerCase() === q)
    || db.scripts.find(s => s.name.toLowerCase() === q);
}

function findCommand(db, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  return db.commands.find(c => (c.id || '').toLowerCase() === q)
    || db.commands.find(c => (c.trigger || '').toLowerCase() === q);
}

function helpText() {
  return [
    '🤖 **QUẢN LÝ BOT BẰNG LỆNH (KHÔNG DÙNG WEB)**',
    '📥 **Nạp lệnh / Script bằng gửi file:**',
    '• `!nap [trigger] [tên]` (hoặc `!lenh add`) + đính kèm `.js`, `.py`, `.json`, `.txt`',
    '  - `.js`/`.py`: hỗ trợ header `// @trigger: !hi`, `// @name:`, `// @match:`, `// @cooldown:` (`# @...` cho Python). Không ghi trigger -> lấy `!<tên_file>`.',
    '  - `.json`: nạp 1 script/command hoặc gói `{ commands, scripts, tags }`.',
    '  - `.txt`: tạo lệnh trả lời tự động từ nội dung file.',
    '  - Hoặc `!lenh add !hi` kèm codeblock ```` ```js ... ``` ````.',
    '📜 **Script & Lệnh:**',
    '• `!lenh list` | `!lenh info <trigger|id>` (tải lại file code)',
    '• `!lenh on <id>` / `!lenh off <id>` / `!lenh del <id>`',
    '• `!script set <id> <field> <val>` (`trigger`, `name`, `matchType`, `cooldown`, `replyMode`, `deleteAfter`, `channels`, `fromIds`, `timeoutMs`)',
    '• `!script test <id> [input]` | `!cmd add <trigger> | <reply1> [|| <reply2>]`',
    '📎 **Nhận & Quản lý Ảnh / File:**',
    '• `!luufile` / `!nhanfile` + ảnh/video/file (hoặc DM / @tag bot kèm file) -> lưu vào `received-files/`',
    '• `!files` | `!file get <tên>` | `!file del <tên>`',
    '⚙️ **Hệ thống & Tu Tiên:**',
    '• `!bot status` | `!bot scan` | `!bot log [số|clear]` | `!bot export`',
    '• `!bot say <#kênh> <nội dung>` (kèm ảnh/file nếu muốn)',
    '• `!bot template list` | `!bot template add <id>`',
    '• `!bot tag list` | `!bot tag set <tên> <giá_trị>` | `!bot tag del <tên>`',
    '• `!bot admin list|add|del @user`',
    '• `!ttadmin players|set|reset|sendmenu|ai`'
  ].join('\n');
}

function createManager(ctx) {
  // ctx: { client, db, saveNow, normalize, cleanScript, newId, idFrom, scanAll, LOGS, log, TEMPLATES, runtimeInfo, runScript, tutien, fmtDur }

  async function handleLoadAttachments(msg, args) {
    const db = ctx.db();
    const atts = [...(msg.attachments?.values?.() || [])];
    if (!atts.length) {
      const cb = extractCodeBlock(msg.content);
      if (!cb) return false;
      const trig = args[0];
      if (!trig) {
        await msg.reply('⚠️ Thiếu trigger. Ví dụ: `!lenh add !hi` kèm codeblock.');
        return true;
      }
      const name = args.slice(1).join(' ') || trig;
      const existing = findScript(db, trig);
      if (existing) {
        existing.language = cb.language;
        existing.code = cb.code;
        if (args.length > 1) existing.name = name;
        ctx.saveNow();
        await msg.reply(`✅ Đã cập nhật script **${existing.name}** (\`${existing.trigger}\`, ${cb.language}).`);
      } else {
        const s = ctx.cleanScript({ id: ctx.newId(), name, language: cb.language, trigger: trig, code: cb.code, enabled: true });
        db.scripts.push(s);
        ctx.saveNow();
        await msg.reply(`✅ Đã nạp script mới **${s.name}** (\`${s.trigger}\`, ${s.language}, id: \`${s.id}\`).`);
      }
      return true;
    }

    const results = [];
    for (const att of atts) {
      const ext = path.extname(att.name || '').toLowerCase();
      let buf;
      try {
        buf = await downloadAttachment(att);
      } catch (e) {
        results.push(`❌ ${att.name}: ${e.message}`);
        continue;
      }
      const text = buf.toString('utf8');

      if (ext === '.js' || ext === '.py') {
        const lang = ext === '.py' ? 'python' : 'javascript';
        const meta = parseMetaComments(text, lang);
        const trigArg = args[0];
        const nameArg = args.slice(1).join(' ');
        const stem = path.basename(att.name, ext).replace(/[^\w!-]/g, '_');
        const trigger = trigArg || meta.trigger || (stem.startsWith('!') ? stem : '!' + stem);
        const name = nameArg || meta.name || path.basename(att.name, ext);
        const existing = findScript(db, trigger) || (meta.id ? findScript(db, meta.id) : null);

        const patch = {
          name,
          language: lang,
          trigger,
          matchType: meta.match || meta.matchtype || (existing?.matchType || 'startsWith'),
          replyMode: meta.replymode || (existing?.replyMode || 'reply'),
          cooldown: meta.cooldown != null ? Number(meta.cooldown) : (existing?.cooldown || 0),
          deleteAfter: meta.deleteafter != null ? Number(meta.deleteAfter) : (existing?.deleteAfter || 0),
          channels: meta.channels != null ? meta.channels : (existing?.channels || ''),
          fromIds: meta.fromids != null ? meta.fromIds : (existing?.fromIds || ''),
          timeoutMs: meta.timeoutms != null ? Number(meta.timeoutms) : (existing?.timeoutMs ?? 5000),
          code: text,
          enabled: true
        };

        if (existing) {
          Object.assign(existing, ctx.cleanScript({ ...existing, ...patch, id: existing.id }));
          results.push(`🔄 Cập nhật script **${existing.name}** (\`${existing.trigger}\`, ${lang}, id: \`${existing.id}\`)`);
        } else {
          const s = ctx.cleanScript({ id: meta.id || ctx.newId(), ...patch });
          db.scripts.push(s);
          results.push(`✅ Nạp script mới **${s.name}** (\`${s.trigger}\`, ${lang}, id: \`${s.id}\`)`);
        }
      } else if (ext === '.json') {
        let parsed;
        try { parsed = JSON.parse(text); } catch {
          results.push(`❌ ${att.name}: JSON không hợp lệ.`);
          continue;
        }
        let addedScripts = 0, updatedScripts = 0, addedCmds = 0, updatedCmds = 0, addedTags = 0;

        const importScript = obj => {
          const trig = obj.trigger;
          const ex = (obj.id && findScript(db, obj.id)) || (trig && findScript(db, trig));
          if (ex) {
            Object.assign(ex, ctx.cleanScript({ ...ex, ...obj, id: ex.id }));
            updatedScripts++;
          } else {
            db.scripts.push(ctx.cleanScript({ ...obj, id: obj.id || ctx.newId() }));
            addedScripts++;
          }
        };
        const importCmd = obj => {
          const trig = obj.trigger;
          const ex = (obj.id && findCommand(db, obj.id)) || (trig && findCommand(db, trig));
          if (ex) {
            Object.assign(ex, obj, { id: ex.id });
            updatedCmds++;
          } else {
            db.commands.push({ enabled: true, matchType: 'startsWith', replyMode: 'reply', defaultReplies: [], rules: [], ...obj, id: obj.id || ctx.newId() });
            addedCmds++;
          }
        };

        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item.code === 'string') importScript(item);
            else if (item && item.trigger) importCmd(item);
          }
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.scripts)) parsed.scripts.forEach(importScript);
          if (Array.isArray(parsed.commands)) parsed.commands.forEach(importCmd);
          if (Array.isArray(parsed.tags)) {
            for (const tg of parsed.tags) {
              if (!tg?.name) continue;
              const ex = db.tags.find(x => x.name === tg.name);
              if (ex) ex.value = tg.value ?? '';
              else { db.tags.push({ name: tg.name, value: tg.value ?? '' }); addedTags++; }
            }
          }
          if (!parsed.scripts && !parsed.commands && !parsed.tags) {
            if (typeof parsed.code === 'string') importScript(parsed);
            else if (parsed.trigger) importCmd(parsed);
          }
        }
        results.push(`📦 Nạp JSON **${att.name}**: +${addedScripts} script (${updatedScripts} cập nhật), +${addedCmds} lệnh (${updatedCmds} cập nhật), +${addedTags} tag.`);
      } else if (ext === '.txt' || ext === '.md') {
        const stem = path.basename(att.name, ext).replace(/[^\w!-]/g, '_');
        const trigger = args[0] || (stem.startsWith('!') ? stem : '!' + stem);
        const replyText = text.trim().slice(0, 2000);
        const ex = findCommand(db, trigger);
        if (ex) {
          ex.defaultReplies = [replyText];
          ex.enabled = true;
          results.push(`🔄 Cập nhật lệnh text \`${trigger}\` từ **${att.name}**.`);
        } else {
          db.commands.push({
            id: ctx.newId(),
            enabled: true,
            trigger,
            matchType: 'startsWith',
            replyMode: 'reply',
            pick: 'random',
            deleteAfter: 0,
            defaultReplies: [replyText],
            rules: []
          });
          results.push(`✅ Tạo lệnh text \`${trigger}\` từ **${att.name}**.`);
        }
      } else {
        // File ảnh/video/tài liệu khác: lưu vào received-files/
        const entry = saveReceivedFile(buf, att, msg);
        results.push(`📎 Đã nhận & lưu file **${entry.savedName}** (${fmtSize(entry.size)}) vào \`received-files/\`.`);
      }
    }

    ctx.saveNow();
    await sendTextOrFile(msg, results.join('\n'));
    return true;
  }

  async function handleFilesCmd(msg, sub, args) {
    const db = ctx.db();
    if (sub === 'receive') {
      const atts = [...(msg.attachments?.values?.() || [])];
      if (!atts.length) {
        await msg.reply('⚠️ Hãy đính kèm ảnh, video hoặc file bất kỳ cùng lệnh `!luufile` / `!nhanfile`.');
        return true;
      }
      const saved = [];
      for (const att of atts) {
        try {
          const buf = await downloadAttachment(att);
          const entry = saveReceivedFile(buf, att, msg);
          saved.push(`✅ **${entry.savedName}** (${fmtSize(entry.size)}, \`${entry.contentType}\`)`);
        } catch (e) {
          saved.push(`❌ ${att.name}: ${e.message}`);
        }
      }
      await sendTextOrFile(msg, '📥 **Đã nhận file:**\n' + saved.join('\n'));
      return true;
    }

    if (!isBotAdmin(msg, db)) {
      await msg.reply('🚫 Chỉ Admin bot mới có quyền xem/lấy/xóa kho file.');
      return true;
    }

    if (sub === 'list') {
      const list = listReceivedFiles();
      if (!list.length) {
        await msg.reply('📂 Kho `received-files/` hiện đang trống.');
        return true;
      }
      const lines = list.map((f, i) => `${i + 1}. \`${f.savedName}\` (${fmtSize(f.size)})${f.senderName ? ' — gửi bởi ' + f.senderName : ''}`);
      await sendTextOrFile(msg, `📂 **Danh sách file đã nhận (${list.length}):**\n` + lines.join('\n'), 'files.txt');
      return true;
    }

    if (sub === 'get') {
      const name = sanitizeFilename(args.join(' '));
      if (!name) { await msg.reply('⚠️ Nhập tên file: `!file get <tên_file>`'); return true; }
      const p = path.join(RECEIVED_DIR, name);
      if (!fs.existsSync(p)) { await msg.reply(`❌ Không tìm thấy file \`${name}\`.`); return true; }
      const stat = fs.statSync(p);
      if (stat.size > MAX_UPLOAD_BYTES) {
        await msg.reply(`⚠️ File \`${name}\` nặng ${fmtSize(stat.size)}, vượt giới hạn gửi lên Discord (25MB).`);
        return true;
      }
      const att = new AttachmentBuilder(p, { name });
      await msg.reply({ content: `📎 File \`${name}\` (${fmtSize(stat.size)}):`, files: [att] });
      return true;
    }

    if (sub === 'del') {
      const name = sanitizeFilename(args.join(' '));
      const p = path.join(RECEIVED_DIR, name);
      if (!name || !fs.existsSync(p)) { await msg.reply(`❌ Không tìm thấy file \`${name}\`.`); return true; }
      fs.unlinkSync(p);
      const idx = readFileIndex().filter(x => x.savedName !== name);
      writeFileIndex(idx);
      await msg.reply(`🗑️ Đã xóa file \`${name}\`.`);
      return true;
    }

    return false;
  }

  async function handleLenhOrScript(msg, sub, args) {
    const db = ctx.db();
    if (!sub || sub === 'help') {
      await sendTextOrFile(msg, helpText(), 'bot-help.txt');
      return true;
    }
    if (sub === 'add' || sub === 'load' || sub === 'nap') {
      const ok = await handleLoadAttachments(msg, args);
      if (!ok) {
        await msg.reply('⚠️ Hãy đính kèm file `.js` / `.py` / `.json` / `.txt` hoặc codeblock.\nVí dụ: `!nap !hi` (kèm file `hi.js`).');
      }
      return true;
    }
    if (sub === 'list' || sub === 'ls') {
      const sLines = db.scripts.map((s, i) => `${i + 1}. ${s.enabled !== false ? '🟢' : '🔴'} \`${s.trigger}\` — **${s.name}** (${s.language}, id: \`${s.id}\`)`);
      const cLines = db.commands.map((c, i) => `${i + 1}. ${c.enabled !== false ? '🟢' : '🔴'} \`${c.trigger}\` — text/mod (${(c.defaultReplies || []).length} reply, id: \`${c.id || '-'}\`)`);
      const out = [
        `📜 **SCRIPTS (${db.scripts.length}):**`,
        sLines.length ? sLines.join('\n') : '(trống)',
        '',
        `💬 **LỆNH TEXT/MOD (${db.commands.length}):**`,
        cLines.length ? cLines.join('\n') : '(trống)'
      ].join('\n');
      await sendTextOrFile(msg, out, 'danh-sach-lenh.txt');
      return true;
    }
    if (sub === 'info' || sub === 'export') {
      const q = args.join(' ');
      if (!q && sub === 'export') {
        const att = new AttachmentBuilder(Buffer.from(JSON.stringify({ scripts: db.scripts, commands: db.commands, tags: db.tags }, null, 2), 'utf8'), { name: 'commands-export.json' });
        await msg.reply({ content: '📦 Xuất toàn bộ scripts, commands và tags:', files: [att] });
        return true;
      }
      const s = findScript(db, q);
      if (s) {
        const ext = s.language === 'python' ? '.py' : '.js';
        const att = new AttachmentBuilder(Buffer.from(s.code || '', 'utf8'), { name: `${s.id}${ext}` });
        const info = `📜 **${s.name}** (\`${s.id}\`)\n• Trigger: \`${s.trigger}\` (${s.matchType})\n• Ngôn ngữ: \`${s.language}\` | Trạng thái: ${s.enabled !== false ? '🟢 Bật' : '🔴 Tắt'}\n• Cooldown: ${s.cooldown}s | Reply: ${s.replyMode} | Timeout: ${s.timeoutMs}ms`;
        await msg.reply({ content: info, files: [att] });
        return true;
      }
      const c = findCommand(db, q);
      if (c) {
        const att = new AttachmentBuilder(Buffer.from(JSON.stringify(c, null, 2), 'utf8'), { name: `cmd_${c.id || 'item'}.json` });
        await msg.reply({ content: `💬 Lệnh \`${c.trigger}\` (${c.enabled !== false ? '🟢 Bật' : '🔴 Tắt'}):`, files: [att] });
        return true;
      }
      await msg.reply(`❌ Không tìm thấy script/lệnh \`${q}\`.`);
      return true;
    }
    if (sub === 'on' || sub === 'off' || sub === 'toggle') {
      const q = args.join(' ');
      const item = findScript(db, q) || findCommand(db, q);
      if (!item) { await msg.reply(`❌ Không tìm thấy \`${q}\`.`); return true; }
      item.enabled = sub === 'on' ? true : sub === 'off' ? false : !(item.enabled !== false);
      ctx.saveNow();
      await msg.reply(`${item.enabled ? '🟢 Đã bật' : '🔴 Đã tắt'} \`${item.trigger}\`${item.name ? ` (**${item.name}**)` : ''}.`);
      return true;
    }
    if (sub === 'del' || sub === 'delete' || sub === 'rm') {
      const q = args.join(' ');
      const si = db.scripts.findIndex(s => s.id.toLowerCase() === q.toLowerCase() || s.trigger.toLowerCase() === q.toLowerCase() || s.name.toLowerCase() === q.toLowerCase());
      if (si >= 0) {
        const removed = db.scripts.splice(si, 1)[0];
        ctx.saveNow();
        await msg.reply(`🗑️ Đã xóa script **${removed.name}** (\`${removed.trigger}\`).`);
        return true;
      }
      const ci = db.commands.findIndex(c => (c.id || '').toLowerCase() === q.toLowerCase() || (c.trigger || '').toLowerCase() === q.toLowerCase());
      if (ci >= 0) {
        const removed = db.commands.splice(ci, 1)[0];
        ctx.saveNow();
        await msg.reply(`🗑️ Đã xóa lệnh \`${removed.trigger}\`.`);
        return true;
      }
      await msg.reply(`❌ Không tìm thấy \`${q}\`.`);
      return true;
    }
    if (sub === 'set') {
      const [target, field, ...valParts] = args;
      const val = valParts.join(' ');
      const s = findScript(db, target);
      if (!s) { await msg.reply(`❌ Không tìm thấy script \`${target || ''}\`.`); return true; }
      const allowed = ['trigger', 'name', 'matchType', 'cooldown', 'replyMode', 'deleteAfter', 'channels', 'fromIds', 'timeoutMs'];
      if (!allowed.includes(field)) {
        await msg.reply(`⚠️ Field hợp lệ: ${allowed.map(x => `\`${x}\``).join(', ')}`);
        return true;
      }
      const updated = ctx.cleanScript({ ...s, [field]: ['cooldown', 'deleteAfter', 'timeoutMs'].includes(field) ? Number(val) : val });
      Object.assign(s, updated);
      ctx.saveNow();
      await msg.reply(`✅ Đã cập nhật \`${field}\` của **${s.name}** thành \`${s[field]}\`.`);
      return true;
    }
    if (sub === 'test') {
      const [target, ...restArgs] = args;
      const s = findScript(db, target);
      if (!s) { await msg.reply(`❌ Không tìm thấy script \`${target || ''}\`.`); return true; }
      const testText = restArgs.length ? `${s.trigger} ${restArgs.join(' ')}` : s.trigger;
      const r = await ctx.runScript(s.language, s.code, {
        ctx: {
          content: testText, rest: restArgs.join(' '), args: restArgs, match: [],
          user: { id: msg.author.id, username: msg.author.username, display: msg.member?.displayName || msg.author.username, mention: `<@${msg.author.id}>`, roles: [], roleIds: [], isAdmin: true, isOwner: true },
          mentions: [], channelId: msg.channelId, guildId: msg.guild?.id || '', guildName: msg.guild?.name || 'Test', messageId: msg.id, now: Date.now(), recent: [], attachments: []
        },
        store: JSON.parse(JSON.stringify(db.scriptData.byScript[s.id] || {})),
        shared: JSON.parse(JSON.stringify(db.scriptData.shared || {}))
      }, s.timeoutMs);
      const summary = [
        `🧪 **Test \`${s.name}\`** (${r.ok ? 'OK' : 'LỖI'}, ${r.ms}ms)`,
        r.error ? `❌ Lỗi:\n\`\`\`\n${String(r.error).slice(0, 800)}\n\`\`\`` : '',
        r.out?.replies?.length ? `💬 Replies:\n${r.out.replies.join('\n---\n')}` : '',
        r.stdout?.trim() ? `📤 Stdout:\n\`\`\`\n${r.stdout.trim().slice(0, 600)}\n\`\`\`` : ''
      ].filter(Boolean).join('\n');
      await sendTextOrFile(msg, summary || '✅ Chạy xong (không có output).', 'test-output.txt');
      return true;
    }
    return false;
  }

  async function handleBotAdmin(msg, args) {
    const db = ctx.db();
    const sub = (args[0] || 'help').toLowerCase();
    const rest = args.slice(1);

    if (sub === 'help') { await sendTextOrFile(msg, helpText(), 'bot-help.txt'); return true; }
    if (sub === 'status') {
      const rt = Object.entries(ctx.runtimeInfo()).map(([k, v]) => `${k}: ${v.ok ? v.version : 'không có'}`).join(' | ');
      const files = listReceivedFiles().length;
      const memMB = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
      await msg.reply([
        '🤖 **TRẠNG THÁI BOT**',
        `• Online: **${ctx.client.user?.tag || 'chưa sẵn sàng'}** | Server: **${ctx.client.guilds.cache.size}**`,
        `• Uptime: **${ctx.fmtDur(process.uptime())}** | RAM: **${memMB} MB**`,
        `• Scripts: **${db.scripts.length}** | Lệnh: **${db.commands.length}** | Tags: **${db.tags.length}** | File đã nhận: **${files}**`,
        `• Runtime: ${rt}`
      ].join('\n'));
      return true;
    }
    if (sub === 'scan') {
      await ctx.scanAll();
      await msg.reply(`✅ Đã quét xong: **${Object.keys(db.roles).length}** role, **${Object.keys(db.channels).length}** kênh, **${Object.keys(db.members).length}** thành viên.`);
      return true;
    }
    if (sub === 'log' || sub === 'logs') {
      if ((rest[0] || '').toLowerCase() === 'clear') {
        ctx.LOGS.length = 0;
        await msg.reply('🧹 Đã xóa toàn bộ log.');
        return true;
      }
      const n = Math.min(Math.max(parseInt(rest[0], 10) || 25, 1), 200);
      const slice = ctx.LOGS.slice(-n);
      if (!slice.length) { await msg.reply('📭 Chưa có log nào.'); return true; }
      const lines = slice.map(e => `[${new Date(e.t).toLocaleTimeString('vi-VN')}][${e.type}] ${e.user ? e.user + ': ' : ''}${e.text}`);
      await sendTextOrFile(msg, lines.join('\n'), 'bot-logs.txt');
      return true;
    }
    if (sub === 'say') {
      const chId = ctx.idFrom(rest[0]);
      const body = rest.slice(1).join(' ');
      if (!chId || (!body && !msg.attachments?.size)) {
        await msg.reply('⚠️ Cú pháp: `!bot say <#kênh|ID> <nội dung>` (có thể kèm file/ảnh).');
        return true;
      }
      const ch = await ctx.client.channels.fetch(chId).catch(() => null);
      if (!ch || !ch.isTextBased()) { await msg.reply('❌ Không tìm thấy kênh text này.'); return true; }
      const files = [];
      for (const att of [...(msg.attachments?.values?.() || [])]) {
        const buf = await downloadAttachment(att);
        files.push(new AttachmentBuilder(buf, { name: att.name }));
      }
      await ch.send({ content: body || undefined, files: files.length ? files : undefined });
      await msg.reply(`✅ Đã gửi tới <#${ch.id}>.`);
      return true;
    }
    if (sub === 'export') {
      const p = path.join(__dirname, 'data.json');
      if (!fs.existsSync(p)) { await msg.reply('❌ Chưa có `data.json`.'); return true; }
      const att = new AttachmentBuilder(p, { name: `data_${Date.now()}.json` });
      await msg.reply({ content: '💾 Backup toàn bộ `data.json`:', files: [att] });
      return true;
    }
    if (sub === 'template') {
      const act = (rest[0] || 'list').toLowerCase();
      if (act === 'list') {
        const lines = ctx.TEMPLATES.map(t => `• \`${t.id}\` — **${t.name}** (\`${t.trigger}\`, ${t.language})`);
        await sendTextOrFile(msg, '📚 **Script mẫu có sẵn:**\n' + lines.join('\n'), 'templates.txt');
        return true;
      }
      if (act === 'add') {
        const tid = rest[1];
        const tpl = ctx.TEMPLATES.find(t => t.id === tid);
        if (!tpl) { await msg.reply(`❌ Không có mẫu \`${tid || ''}\`. Dùng \`!bot template list\` để xem.`); return true; }
        const ex = findScript(db, tpl.id) || findScript(db, tpl.trigger);
        if (ex) {
          Object.assign(ex, ctx.cleanScript({ ...tpl, id: ex.id, enabled: true }));
          ctx.saveNow();
          await msg.reply(`🔄 Đã cập nhật từ mẫu **${tpl.name}** (\`${tpl.trigger}\`).`);
        } else {
          db.scripts.push(ctx.cleanScript({ ...tpl, enabled: true }));
          ctx.saveNow();
          await msg.reply(`✅ Đã nạp mẫu **${tpl.name}** (\`${tpl.trigger}\`).`);
        }
        return true;
      }
    }
    if (sub === 'tag') {
      const act = (rest[0] || 'list').toLowerCase();
      if (act === 'list') {
        const lines = db.tags.map(t => `• \`{${t.name}}\` → ${String(t.value || '').slice(0, 120)}`);
        await sendTextOrFile(msg, lines.length ? '🏷️ **Danh sách Tag:**\n' + lines.join('\n') : '🏷️ Chưa có tag nào.');
        return true;
      }
      if (act === 'set') {
        const name = (rest[1] || '').replace(/[{}]/g, '').trim();
        const val = rest.slice(2).join(' ');
        if (!name || !val) { await msg.reply('⚠️ Cú pháp: `!bot tag set <tên> <nội dung>`'); return true; }
        const ex = db.tags.find(t => t.name === name);
        if (ex) ex.value = val; else db.tags.push({ name, value: val });
        ctx.saveNow();
        await msg.reply(`✅ Đã lưu tag \`{${name}}\`.`);
        return true;
      }
      if (act === 'del') {
        const name = (rest[1] || '').replace(/[{}]/g, '').trim();
        const i = db.tags.findIndex(t => t.name === name);
        if (i < 0) { await msg.reply(`❌ Không thấy tag \`{${name}}\`.`); return true; }
        db.tags.splice(i, 1);
        ctx.saveNow();
        await msg.reply(`🗑️ Đã xóa tag \`{${name}}\`.`);
        return true;
      }
    }
    if (sub === 'admin') {
      const act = (rest[0] || 'list').toLowerCase();
      db.settings.adminIds = Array.isArray(db.settings.adminIds) ? db.settings.adminIds : [];
      if (act === 'list') {
        const envAdmins = String(process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
        const all = [...new Set(['946662197168341053', ...envAdmins, ...db.settings.adminIds])];
        await msg.reply('👑 **Admin bot:**\n' + all.map(id => `• <@${id}> (\`${id}\`)`).join('\n'));
        return true;
      }
      const uid = ctx.idFrom(rest[1]);
      if (!uid) { await msg.reply('⚠️ Tag người dùng hoặc nhập ID.'); return true; }
      if (act === 'add') {
        if (!db.settings.adminIds.includes(uid)) db.settings.adminIds.push(uid);
        ctx.saveNow();
        await msg.reply(`✅ Đã thêm Admin bot: <@${uid}>.`);
        return true;
      }
      if (act === 'del' || act === 'rm') {
        db.settings.adminIds = db.settings.adminIds.filter(x => x !== uid);
        ctx.saveNow();
        await msg.reply(`🗑️ Đã gỡ Admin bot: <@${uid}>.`);
        return true;
      }
    }
    return false;
  }

  async function handleTtAdmin(msg, args) {
    const db = ctx.db();
    const tt = ctx.tutien;
    const T = db.tutien;
    if (!T) { await msg.reply('❌ Chưa có dữ liệu Tu Tiên.'); return true; }
    const sub = (args[0] || '').toLowerCase();
    const rest = args.slice(1);

    if (sub === 'players') {
      const arr = Object.values(T.players || {});
      if (!arr.length) { await msg.reply('📭 Chưa có người chơi Tu Tiên nào.'); return true; }
      const lines = arr.slice(0, 100).map((p, i) => `${i + 1}. <@${p.id}> (${p.name || p.id}) — Cảnh giới ${p.realm}, Tầng ${p.tier}, Đạo: ${p.dao || 0}`);
      await sendTextOrFile(msg, `⚔️ **Người chơi Tu Tiên (${arr.length}):**\n` + lines.join('\n'), 'tutien-players.txt');
      return true;
    }
    if (sub === 'set') {
      const uid = ctx.idFrom(rest[0]);
      const field = (rest[1] || '').toLowerCase();
      const val = rest.slice(2).join(' ');
      if (!uid || !field || !val) {
        await msg.reply('⚠️ Cú pháp: `!ttadmin set @user <realm|tier|exp|dao> <giá_trị>`');
        return true;
      }
      const p = tt.getPlayer(uid, uid);
      if (field === 'realm') p.realm = Math.max(0, Math.min(T.realms.length - 1, parseInt(val, 10) || 0));
      else if (field === 'tier') p.tier = Math.max(1, parseInt(val, 10) || 1);
      else if (field === 'dao') p.dao = Math.max(0, Number(val) || 0);
      else if (field === 'exp') p.exp = require('./infnum').norm(val);
      else { await msg.reply('⚠️ Field hợp lệ: `realm`, `tier`, `exp`, `dao`.'); return true; }
      ctx.saveNow();
      await msg.reply(`✅ Đã cập nhật \`${field}\` cho <@${uid}>.`);
      return true;
    }
    if (sub === 'reset') {
      const uid = ctx.idFrom(rest[0]);
      if (!uid) { await msg.reply('⚠️ Cú pháp: `!ttadmin reset @user`'); return true; }
      const p = tt.getPlayer(uid, uid);
      p.realm = 0; p.tier = 1; p.exp = require('./infnum').ZERO(); p.equipped = []; p.wins = p.losses = 0;
      ctx.saveNow();
      await msg.reply(`🔄 Đã reset Tu Tiên cho <@${uid}>.`);
      return true;
    }
    if (sub === 'sendmenu') {
      const mid = rest[0];
      const chId = ctx.idFrom(rest[1]) || msg.channelId;
      const menu = (T.menus || []).find(m => m.id === mid);
      if (!menu) {
        const ids = (T.menus || []).map(m => `\`${m.id}\``).join(', ');
        await msg.reply(`❌ Không tìm thấy menu \`${mid || ''}\`. Hiện có: ${ids || '(trống)'}`);
        return true;
      }
      const ch = await ctx.client.channels.fetch(chId).catch(() => null);
      if (!ch || !ch.isTextBased()) { await msg.reply('❌ Kênh không hợp lệ.'); return true; }
      const sample = { id: 'any', name: 'Đạo hữu', realm: 0, tier: 1, exp: require('./infnum').ZERO(), wins: 0, losses: 0, dao: 0 };
      await ch.send(tt.buildPayload(menu, tt.playerVars(sample, { result: '(nội dung kết quả)', title: menu.name }), 'any'));
      await msg.reply(`✅ Đã gửi menu \`${mid}\` tới <#${ch.id}>.`);
      return true;
    }
    if (sub === 'ai') {
      const cfg = tt.aiConfig();
      if (!cfg) { await msg.reply('🤖 AI Tu Tiên đang tắt.'); return true; }
      const n = await tt.narrate({ kieu: 'uy_ap', chenh_canh_gioi: 1, nguoi_thang: { name: 'Lão Tổ' }, nguoi_thua: { name: 'Tiểu Tử' }, ket_qua: 'thắng áp đảo' }, '(AI không phản hồi)');
      await msg.reply(`🤖 **AI Test (${n.ai ? 'OK' : 'LỖI'}, ${n.ms}ms):**\n${n.text}${n.error ? '\nLỗi: ' + n.error : ''}`);
      return true;
    }
    await msg.reply('⚠️ Lệnh Tu Tiên Admin: `players`, `set`, `reset`, `sendmenu`, `ai`.');
    return true;
  }

  async function onMessage(msg) {
    if (!msg || msg.author?.bot) return false;
    const db = ctx.db();
    const raw = (msg.content || '').trim();
    const parts = raw ? raw.split(/\s+/) : [];
    const head = (parts[0] || '').toLowerCase();

    // 1. Lệnh nhận ảnh / file từ người dùng bất kỳ
    if (head === '!luufile' || head === '!nhanfile' || head === '!upload') {
      return handleFilesCmd(msg, 'receive', parts.slice(1));
    }
    if (head === '!files') {
      return handleFilesCmd(msg, 'list', parts.slice(1));
    }
    if (head === '!file') {
      const sub = (parts[1] || 'list').toLowerCase();
      return handleFilesCmd(msg, sub, parts.slice(2));
    }
    if (head === '!layfile') {
      return handleFilesCmd(msg, 'get', parts.slice(1));
    }

    // 2. Lệnh quản lý (chỉ Admin)
    const isMgmtHead = ['!bot', '!lenh', '!script', '!nap', '!cmd', '!ttadmin'].includes(head);
    if (isMgmtHead) {
      if (!isBotAdmin(msg, db)) {
        await msg.reply('🚫 Bạn không có quyền quản lý bot (cần quyền Administrator, chủ server, hoặc ID trong `ADMIN_IDS`).').catch(() => {});
        return true;
      }
      if (head === '!nap') return handleLenhOrScript(msg, 'add', parts.slice(1));
      if (head === '!lenh' || head === '!script') return handleLenhOrScript(msg, (parts[1] || 'help').toLowerCase(), parts.slice(2));
      if (head === '!cmd') {
        const sub = (parts[1] || 'list').toLowerCase();
        if (sub === 'add') {
          const restStr = raw.slice(parts[0].length).trim().slice(parts[1].length).trim();
          const sep = restStr.indexOf('|');
          if (sep < 0) {
            if (msg.attachments?.size) return handleLoadAttachments(msg, parts.slice(2));
            await msg.reply('⚠️ Cú pháp: `!cmd add <trigger> | <câu trả lời 1> [|| <câu trả lời 2>]`');
            return true;
          }
          const trigger = restStr.slice(0, sep).trim();
          const replies = restStr.slice(sep + 1).split('||').map(s => s.trim()).filter(Boolean);
          if (!trigger || !replies.length) { await msg.reply('⚠️ Thiếu trigger hoặc câu trả lời.'); return true; }
          const ex = findCommand(db, trigger);
          if (ex) { ex.defaultReplies = replies; ex.enabled = true; }
          else db.commands.push({ id: ctx.newId(), enabled: true, trigger, matchType: 'startsWith', replyMode: 'reply', pick: 'random', deleteAfter: 0, defaultReplies: replies, rules: [] });
          ctx.saveNow();
          await msg.reply(`✅ Đã ${ex ? 'cập nhật' : 'thêm'} lệnh \`${trigger}\` (${replies.length} câu trả lời).`);
          return true;
        }
        return handleLenhOrScript(msg, sub, parts.slice(2));
      }
      if (head === '!bot') return handleBotAdmin(msg, parts.slice(1));
      if (head === '!ttadmin') return handleTtAdmin(msg, parts.slice(1));
    }

    // 3. Tự động nhận ảnh/file khi user DM bot hoặc @mention bot kèm file (mà không phải lệnh khác)
    const mentionedBot = ctx.client.user && msg.mentions?.users?.has(ctx.client.user.id);
    if (msg.attachments?.size && (!msg.guild || mentionedBot) && !raw.startsWith('!')) {
      return handleFilesCmd(msg, 'receive', []);
    }

    return false;
  }

  return { onMessage, isBotAdmin, listReceivedFiles, saveReceivedFile, RECEIVED_DIR };
}

module.exports = { createManager };
