require('dotenv').config();
const express = require('express');
const fs = require('fs');
const {
  Client,
  GatewayIntentBits,
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  AuditLogEvent,
  Partials,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { GoogleGenAI, Type } = require('@google/genai');

const app = express();
app.get('/', (req, res) => res.send('Jarvis systems online.'));
app.listen(process.env.PORT || 3000, () => console.log('Keep-alive server running'));

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function resolveMember(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<@!>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) {
    try { return await guild.members.fetch(cleanId); } catch { return null; }
  }
  const q = cleanId.toLowerCase();
  const members = await guild.members.fetch();
  return members.find((m) =>
    m.user.username.toLowerCase() === q || m.displayName.toLowerCase() === q ||
    m.user.username.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q)
  ) || null;
}

function resolveRole(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<@&>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) return guild.roles.cache.get(cleanId) || null;
  const q = cleanId.toLowerCase();
  return guild.roles.cache.find((r) => r.name.toLowerCase() === q) ||
    guild.roles.cache.find((r) => r.name.toLowerCase().includes(q)) || null;
}

function resolveChannel(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<#>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) return guild.channels.cache.get(cleanId) || null;
  const q = cleanId.toLowerCase();
  return guild.channels.cache.find((c) => c.name.toLowerCase() === q) ||
    guild.channels.cache.find((c) => c.name.toLowerCase().includes(q)) || null;
}

const spamTracker = new Map();
const nukeTracker = new Map();

client.on('messageCreate', async (msg) => {
  if (msg.author.bot || !msg.guild || msg.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
  const key = msg.guild.id + ':' + msg.author.id;
  const now = Date.now();
  const recent = (spamTracker.get(key) || []).filter((t) => now - t < 4000);
  recent.push(now);
  spamTracker.set(key, recent);
  if (recent.length >= 5) {
    spamTracker.delete(key);
    try {
      const fetched = await msg.channel.messages.fetch({ limit: 15 });
      const userMsgs = fetched.filter((m) => m.author.id === msg.author.id && now - m.createdTimestamp < 10000);
      await msg.channel.bulkDelete(userMsgs, true);
      if (msg.member?.moderatable) await msg.member.timeout(60000, 'Jarvis Auto-Mod: Spam');
      const warn = await msg.channel.send('🛡️ **Anti-Spam:** Purged spam from **' + msg.author.tag + '** (1m timeout).');
      setTimeout(() => warn.delete().catch(() => {}), 6000);
    } catch (e) { console.error(e); }
  }
});

async function handleNukeCheck(guild, auditType, label) {
  try {
    const logs = await guild.fetchAuditLogs({ limit: 1, type: auditType });
    const entry = logs.entries.first();
    if (!entry || Date.now() - entry.createdTimestamp > 5000) return;
    const exec = entry.executor;
    if (!exec || exec.id === client.user.id || exec.id === guild.ownerId) return;
    const key = guild.id + ':' + exec.id;
    const now = Date.now();
    const actions = (nukeTracker.get(key) || []).filter((t) => now - t < 10000);
    actions.push(now);
    nukeTracker.set(key, actions);
    if (actions.length >= 3) {
      nukeTracker.delete(key);
      const member = await guild.members.fetch(exec.id).catch(() => null);
      if (member && member.manageable) await member.roles.set([], 'Jarvis Anti-Nuke');
      const alertCh = guild.systemChannel || guild.channels.cache.find((c) => c.isTextBased() && c.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages));
      if (alertCh) await alertCh.send('🚨 **ANTI-NUKE TRIGGERED!** Stripped roles from **' + exec.tag + '** for rapid ' + label + ' deletion.');
    }
  } catch (e) { console.error(e); }
}

client.on('channelDelete', (ch) => { if (ch.guild) handleNukeCheck(ch.guild, AuditLogEvent.ChannelDelete, 'channel'); });
client.on('roleDelete', (role) => { if (role.guild) handleNukeCheck(role.guild, AuditLogEvent.RoleDelete, 'role'); });
const toolDeclarations = [
  { name: 'create_channels', description: 'Create text, voice, or category channels. Use exactNames array when creating channels with custom Unicode/aesthetic symbols or specific individual names.', parameters: { type: Type.OBJECT, properties: { prefix: { type: Type.STRING, description: 'Base name if creating numbered channels' }, count: { type: Type.INTEGER, description: 'Number of channels (default 1)' }, exactNames: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of exact channel names to create (preserves Unicode borders/symbols like ・ │ ╭ ╰ 乂)' }, channelType: { type: Type.STRING, description: '"text", "voice", or "category"' } }, required: ['count'] } },
  { name: 'delete_channels', description: 'Delete channels starting with a prefix', parameters: { type: Type.OBJECT, properties: { prefix: { type: Type.STRING } }, required: ['prefix'] } },
  { name: 'rename_channel', description: 'Rename an existing channel', parameters: { type: Type.OBJECT, properties: { channel: { type: Type.STRING }, newName: { type: Type.STRING } }, required: ['channel', 'newName'] } },
  { name: 'move_channel', description: 'Move a channel into a category', parameters: { type: Type.OBJECT, properties: { channel: { type: Type.STRING }, category: { type: Type.STRING } }, required: ['channel', 'category'] } },
  { name: 'set_channel_topic', description: 'Set topic of a text channel', parameters: { type: Type.OBJECT, properties: { channel: { type: Type.STRING }, topic: { type: Type.STRING } }, required: ['channel', 'topic'] } },
  { name: 'clone_channel', description: 'Clone an existing channel', parameters: { type: Type.OBJECT, properties: { channel: { type: Type.STRING }, newName: { type: Type.STRING } }, required: ['channel'] } },
  { name: 'lock_channel', description: 'Lock or unlock current channel', parameters: { type: Type.OBJECT, properties: { locked: { type: Type.BOOLEAN } }, required: ['locked'] } },
  { name: 'set_slowmode', description: 'Set slowmode in seconds on current channel', parameters: { type: Type.OBJECT, properties: { seconds: { type: Type.INTEGER } }, required: ['seconds'] } },
  { name: 'purge_messages', description: 'Bulk delete recent messages (1-100)', parameters: { type: Type.OBJECT, properties: { amount: { type: Type.INTEGER }, targetUser: { type: Type.STRING } }, required: ['amount'] } },
  { name: 'warn_member', description: 'Warn a member and log infraction', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, reason: { type: Type.STRING } }, required: ['user', 'reason'] } },
  { name: 'move_member', description: 'Move member to another voice channel', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, voiceChannel: { type: Type.STRING } }, required: ['user', 'voiceChannel'] } },
  { name: 'kick_member', description: 'Kick a member from the server', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, reason: { type: Type.STRING } }, required: ['user'] } },
  { name: 'ban_member', description: 'Ban a member from the server', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, reason: { type: Type.STRING } }, required: ['user'] } },
  { name: 'mass_ban', description: 'Ban multiple users at once', parameters: { type: Type.OBJECT, properties: { users: { type: Type.ARRAY, items: { type: Type.STRING } }, reason: { type: Type.STRING } }, required: ['users'] } },
  { name: 'unban_user', description: 'Unban a user by username or ID', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING } }, required: ['user'] } },
  { name: 'timeout_member', description: 'Timeout or unmute a member in minutes', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, minutes: { type: Type.INTEGER }, reason: { type: Type.STRING } }, required: ['user', 'minutes'] } },
  { name: 'set_nickname', description: 'Change or reset a member nickname', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, nickname: { type: Type.STRING } }, required: ['user', 'nickname'] } },
  { name: 'create_role', description: 'Create a new server role', parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, color: { type: Type.STRING } }, required: ['name'] } },
  { name: 'delete_role', description: 'Delete a role from the server', parameters: { type: Type.OBJECT, properties: { role: { type: Type.STRING } }, required: ['role'] } },
  { name: 'manage_member_role', description: 'Add or remove a role on a member', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, role: { type: Type.STRING }, action: { type: Type.STRING } }, required: ['user', 'role', 'action'] } },
  { name: 'list_members_with_role', description: 'List members holding a role', parameters: { type: Type.OBJECT, properties: { role: { type: Type.STRING } }, required: ['role'] } },
  { name: 'mass_assign_role', description: 'Assign role to users or ["all"]', parameters: { type: Type.OBJECT, properties: { role: { type: Type.STRING }, users: { type: Type.ARRAY, items: { type: Type.STRING } } }, required: ['role', 'users'] } },
  { name: 'edit_role_permissions', description: 'Allow or deny role permission (view, send, connect) in current channel', parameters: { type: Type.OBJECT, properties: { role: { type: Type.STRING }, permission: { type: Type.STRING }, allow: { type: Type.BOOLEAN } }, required: ['role', 'permission', 'allow'] } },
  { name: 'server_audit_log', description: 'Fetch recent audit log actions', parameters: { type: Type.OBJECT, properties: { limit: { type: Type.INTEGER } }, required: [] } },
  { name: 'poll_create', description: 'Create a reaction poll with options', parameters: { type: Type.OBJECT, properties: { question: { type: Type.STRING }, options: { type: Type.ARRAY, items: { type: Type.STRING } } }, required: ['question', 'options'] } },
  { name: 'send_dm', description: 'Send a direct message to a member', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, message: { type: Type.STRING } }, required: ['user', 'message'] } },
  { name: 'schedule_announcement', description: 'Schedule an announcement after delayMinutes', parameters: { type: Type.OBJECT, properties: { delayMinutes: { type: Type.INTEGER }, announcement: { type: Type.STRING }, channel: { type: Type.STRING } }, required: ['delayMinutes', 'announcement'] } },
  { name: 'send_embed', description: 'Send a custom rich embed message to a channel, optionally including an imageUrl or thumbnailUrl', parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING }, description: { type: Type.STRING }, color: { type: Type.STRING, description: 'Hex code or color name like Blue, Red, Gold, Purple' }, imageUrl: { type: Type.STRING, description: 'Optional large banner image URL for the embed' }, thumbnailUrl: { type: Type.STRING, description: 'Optional small corner thumbnail URL' }, footer: { type: Type.STRING }, channel: { type: Type.STRING, description: 'Target channel or "current"' } }, required: ['title', 'description'] } },
  { name: 'set_welcome_message', description: 'Configure an automatic welcome embed (with optional imageUrl) sent to a channel when new members join', parameters: { type: Type.OBJECT, properties: { channel: { type: Type.STRING, description: 'Channel where welcome messages will be sent' }, title: { type: Type.STRING, description: 'Welcome embed title' }, description: { type: Type.STRING, description: 'Welcome text (use {user} to mention the new member and {server} for server name)' }, imageUrl: { type: Type.STRING, description: 'Optional banner image URL' }, color: { type: Type.STRING } }, required: ['channel', 'title', 'description'] } },
  { name: 'set_auto_role', description: 'Set, create, or disable an automatic role given to new human members when they join the server', parameters: { type: Type.OBJECT, properties: { role: { type: Type.STRING, description: 'Role name, @mention, ID, or "disable" to turn off auto-role' }, color: { type: Type.STRING, description: 'Optional color if the role does not exist yet and needs to be created' } }, required: ['role'] } },
  { name: 'create_ticket_panel', description: 'Create an interactive ticket or verification panel with a button that opens modal questions and creates numbered channels (ticket-1, ticket-2, etc.)', parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING, description: 'Embed title' }, description: { type: Type.STRING, description: 'Instructions shown on the panel' }, buttonLabel: { type: Type.STRING, description: 'Button text' }, categoryName: { type: Type.STRING, description: 'Category where ticket channels will open' }, questions: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Up to 5 questions asked in a popup form' }, allowedRoles: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of role names, @mentions, or IDs that can view the created ticket channel (use ["everyone"] to make public)' }, pingRoles: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of role names, @mentions, or IDs to ping when a ticket opens' } }, required: ['title', 'description', 'questions'] } },
  { name: 'check_warnings', description: 'Check or clear a member warning history without adding a new warning', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING }, clear: { type: Type.BOOLEAN, description: 'true to wipe their warnings, false to just view them' } }, required: ['user'] } },
  { name: 'user_info', description: 'Check a member account age, join date, roles, warning count, and mutual servers shared with this bot', parameters: { type: Type.OBJECT, properties: { user: { type: Type.STRING, description: 'Username, @mention, or User ID' } }, required: ['user'] } },
  { name: 'run_discord_action', description: 'Write and execute custom discord.js v14 async code using (require, message, guild, channel, client, Discord, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, resolveMember, resolveRole, resolveChannel, serverRules, customCommands, saveData). When creating a custom !command that targets a user (e.g. !verify @user), use msg.content.toLowerCase().startsWith("!verify") and resolve the target via msg.mentions.members.first() || await resolveMember(msg.guild, arg) rather than msg.member, and check msg.member.permissions.has(PermissionFlagsBits.Administrator) for staff commands.', parameters: { type: Type.OBJECT, properties: { summary: { type: Type.STRING, description: 'Plain English summary of what the code does' }, code: { type: Type.STRING, description: 'Valid async JavaScript body. Return a short confirmation string.' } }, required: ['summary', 'code'] } },
  { name: 'set_server_rule', description: 'ALWAYS use this first when the user says "make a rule" or sets a server policy (such as warn_kick, warn_ban, or a custom behavioral rule)', parameters: { type: Type.OBJECT, properties: { ruleType: { type: Type.STRING, description: '"warn_kick", "warn_ban", or "custom_note"' }, threshold: { type: Type.INTEGER, description: 'Number of warnings for warn_kick or warn_ban' }, ruleText: { type: Type.STRING, description: 'Plain text description of the rule' } }, required: ['ruleType', 'ruleText'] } },
  { name: 'create_custom_command', description: 'Create a custom !command (e.g. !verify, !rules, !vip) that replies with text AND/OR adds/removes roles on a mentioned target user (or the sender if no user is mentioned). Always prefer this over run_discord_action when creating custom !commands.', parameters: { type: Type.OBJECT, properties: { trigger: { type: Type.STRING, description: 'Command trigger starting with ! such as !verify' }, response: { type: Type.STRING, description: 'Reply message (can use {user} for target user mention)' }, addRoles: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of role names, @mentions, or IDs to add to the target user' }, removeRoles: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of role names, @mentions, or IDs to remove from the target user' }, adminOnly: { type: Type.BOOLEAN, description: 'true if only Administrators can trigger this command (default true if modifying roles)' } }, required: ['trigger', 'response'] } },
  { name: 'remove_server_rule', description: 'Remove or clear saved server rules (warn_kick, warn_ban, specific rule number, custom command, or all rules)', parameters: { type: Type.OBJECT, properties: { target: { type: Type.STRING, description: '"all", "warn_kick", "warn_ban", a rule number like "1", or a custom command trigger like "!rules"' } }, required: ['target'] } },

];

const DANGEROUS_TOOLS = new Set(['delete_channels', 'delete_role', 'kick_member', 'ban_member', 'mass_ban', 'purge_messages', 'mass_assign_role', 'run_discord_action']);
const DATA_FILE = './bot_data.json';
const memberWarnings = new Map();
const dmReplyRoutes = new Map();
const serverRules = new Map();
const customCommands = new Map();
const ticketConfigs = new Map();
const welcomeConfigs = new Map();
const autoRoles = new Map();

function saveData() {
  try {
    const obj = {
      warnings: Array.from(memberWarnings.entries()),
      rules: Array.from(serverRules.entries()).map(([k, v]) => [k, { warnKick: v.warnKick, warnBan: v.warnBan, notes: v.notes || [] }]),
      commands: Array.from(customCommands.entries()).map(([k, v]) => [k, Array.from(v.entries())]),
      tickets: Array.from(ticketConfigs.entries()),
      welcomes: Array.from(welcomeConfigs.entries()),
      autoRoles: Array.from(autoRoles.entries()),
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(obj, null, 2));
  } catch (e) { console.error('Save data error:', e); }
}

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const obj = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    (obj.warnings || []).forEach(([k, v]) => memberWarnings.set(k, v));
    (obj.rules || []).forEach(([k, v]) => serverRules.set(k, v));
    (obj.commands || []).forEach(([k, v]) => customCommands.set(k, new Map(v)));
    (obj.tickets || []).forEach(([k, v]) => ticketConfigs.set(k, v));
    (obj.welcomes || []).forEach(([k, v]) => welcomeConfigs.set(k, v));
    (obj.autoRoles || []).forEach(([k, v]) => autoRoles.set(k, v));
    console.log('Loaded saved bot data successfully.');
  } catch (e) { console.error('Load data error:', e); }
}
loadData();


async function buildPreview(guild, functionCalls) {
  const lines = [];
  for (const call of functionCalls) {
    const args = call.args;
    if (call.name === 'delete_channels') {
      const matches = guild.channels.cache.filter((c) => c.name.toLowerCase().startsWith(args.prefix.toLowerCase()));
      lines.push('• **Delete Channels** ("' + args.prefix + '"): ' + (matches.size ? matches.map((c) => '#' + c.name).join(', ') : 'None found'));
    } else if (call.name === 'delete_role') {
      const role = resolveRole(guild, args.role);
      lines.push('• **Delete Role**: ' + (role ? '@' + role.name : args.role));
    } else if (call.name === 'kick_member' || call.name === 'ban_member') {
      const m = await resolveMember(guild, args.user);
      lines.push('• **' + call.name + '**: ' + (m ? m.user.tag : args.user));
    } else if (call.name === 'mass_ban') {
      lines.push('• **Mass Ban**: ' + args.users.join(', '));
    } else if (call.name === 'purge_messages') {
      lines.push('• **Purge Messages**: Up to ' + args.amount + ' message(s)');
    } else if (call.name === 'mass_assign_role') {
      lines.push('• **Mass Assign Role** "' + args.role + '" to: ' + args.users.join(', '));
    } else if (call.name === 'run_discord_action') {
      lines.push('• **Custom Action**: ' + args.summary + '\n```js\n' + args.code.slice(0, 600) + '\n```');
    } else {
      lines.push('• **' + call.name + '**');
    }
  }
  return lines.join('\n');
}
async function executeTools(message, replyMsg, functionCalls) {
  const results = [];
  for (const call of functionCalls) {
    const args = call.args;

    if (call.name === 'create_channels') {
      const t = args.channelType?.toLowerCase();
      const chType = t === 'voice' ? ChannelType.GuildVoice : t === 'category' ? ChannelType.GuildCategory : ChannelType.GuildText;
      const parent = t === 'category' ? null : message.channel.parentId;
      const namesToMake = Array.isArray(args.exactNames) && args.exactNames.length > 0
        ? args.exactNames.slice(0, 20)
        : Array.from({ length: Math.min(Math.max(args.count || 1, 1), 20) }, (_, i) =>
            (args.count || 1) === 1 ? args.prefix : args.prefix + '-' + (i + 1)
          );

      for (const rawName of namesToMake) {
        const cleanName = t === 'category' ? rawName : rawName.replace(/\s+/g, '-');
        const ch = await message.guild.channels.create({ name: cleanName, type: chType, parent });
        results.push('✅ Created ' + (t === 'voice' ? '🔊' : t === 'category' ? '📁' : '#') + ch.name);
      }
    }


    if (call.name === 'delete_channels') {
      const channels = message.guild.channels.cache.filter((c) => c.name.toLowerCase().startsWith(args.prefix.toLowerCase()));
      if (!channels.size) results.push('❌ No channels found starting with "' + args.prefix + '"');
      else for (const [, ch] of channels) { const n = ch.name; await ch.delete(); results.push('✅ Deleted #' + n); }
    }

    if (call.name === 'rename_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch) results.push('❌ Could not find channel "' + args.channel + '".');
      else { const old = ch.name; await ch.setName(args.newName); results.push('✏️ Renamed #' + old + ' to **#' + ch.name + '**'); }
    }

    if (call.name === 'move_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      const cat = message.guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes(args.category.toLowerCase()));
      if (!ch || !cat) results.push('❌ Could not find channel or category.');
      else { await ch.setParent(cat.id); results.push('📂 Moved **#' + ch.name + '** into **' + cat.name + '**'); }
    }

    if (call.name === 'set_channel_topic') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch || !ch.setTopic) results.push('❌ Could not find text channel.');
      else { await ch.setTopic(args.topic); results.push('📌 Updated topic for <#' + ch.id + '>'); }
    }

    if (call.name === 'clone_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch) results.push('❌ Could not find channel.');
      else { const cloned = await ch.clone({ name: args.newName || ch.name + '-copy' }); results.push('📋 Cloned as **#' + cloned.name + '**'); }
    }

    if (call.name === 'lock_channel') {
      await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: args.locked ? false : null });
      results.push(args.locked ? '🔒 Locked <#' + message.channel.id + '>' : '🔓 Unlocked <#' + message.channel.id + '>');
    }

    if (call.name === 'set_slowmode') {
      const secs = Math.min(Math.max(args.seconds, 0), 21600);
      await message.channel.setRateLimitPerUser(secs);
      results.push(secs === 0 ? '✅ Disabled slowmode' : '⏱️ Set slowmode to **' + secs + 's**');
    }

    if (call.name === 'purge_messages') {
      const amount = Math.min(Math.max(args.amount, 1), 100);
      const fetched = await message.channel.messages.fetch({ limit: 100 });
      let toDelete = fetched.filter((m) => m.id !== replyMsg.id && m.id !== message.id);
      if (args.targetUser) {
        const target = await resolveMember(message.guild, args.targetUser);
        if (!target) { results.push('❌ Could not locate user "' + args.targetUser + '".'); continue; }
        toDelete = toDelete.filter((m) => m.author.id === target.id);
      }
      const deleted = await message.channel.bulkDelete(Array.from(toDelete.values()).slice(0, amount), true);
      results.push('🧹 Purged **' + deleted.size + '** message(s).');
    }

            if (call.name === 'warn_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '".');
      else {
        const key = message.guild.id + ':' + member.id;
        const list = memberWarnings.get(key) || [];
        list.push({ reason: args.reason, date: new Date().toLocaleDateString() });
        memberWarnings.set(key, list);
        saveData();
        const rules = serverRules.get(message.guild.id) || {};
        let autoPunish = '';

        if (rules.warnBan && list.length >= rules.warnBan && member.bannable) {
          try { await member.send('🔨 **Auto-Banned from ' + message.guild.name + ':** Reached ' + list.length + ' warnings.'); } catch {}
          await member.ban({ reason: 'Reached ' + list.length + ' warnings (Server Rule)' });
          autoPunish = ' → 🔨 **Auto-Banned** (hit ' + rules.warnBan + '-warning rule)!';
        } else if (rules.warnKick && list.length >= rules.warnKick && member.kickable) {
          try { await member.send('👢 **Auto-Kicked from ' + message.guild.name + ':** Reached ' + list.length + ' warnings.'); } catch {}
          await member.kick('Reached ' + list.length + ' warnings (Server Rule)');
          autoPunish = ' → 👢 **Auto-Kicked** (hit ' + rules.warnKick + '-warning rule)!';
        } else {
          try { await member.send('⚠️ Warning in **' + message.guild.name + '**: ' + args.reason + ' (Total: ' + list.length + ')'); } catch {}
        }
        results.push('⚠️ Warned **' + member.user.tag + '** (Total: **' + list.length + '**) — *' + args.reason + '*' + autoPunish);
      }
    }


    if (call.name === 'move_member') {
      const member = await resolveMember(message.guild, args.user);
      const vc = message.guild.channels.cache.find((c) => c.type === ChannelType.GuildVoice && c.name.toLowerCase().includes(args.voiceChannel.toLowerCase()));
      if (!member || !member.voice.channel || !vc) results.push('❌ Member not in voice or voice channel not found.');
      else { await member.voice.setChannel(vc); results.push('🔊 Moved **' + member.user.tag + '** to **' + vc.name + '**'); }
    }
        if (call.name === 'kick_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member || !member.kickable) results.push('❌ Cannot kick "' + args.user + '" (not found or role too high).');
      else {
        const reason = args.reason || 'Removed via Jarvis';
        let dmNote = '';
        try {
          await member.send('👢 **You were kicked from ' + message.guild.name + '**\n• **Reason:** ' + reason + '\n• **Issued by:** ' + message.author.tag + '\n*(Reply to this DM to message the staff member)*');
          dmReplyRoutes.set(member.id, { admin: message.author, guildName: message.guild.name });
          dmNote = ' (DM sent)';
        } catch { dmNote = ' (DMs closed)'; }
        await member.kick(reason);
        results.push('👢 Kicked **' + member.user.tag + '**' + dmNote);
      }
    }

    if (call.name === 'ban_member') {
      const member = await resolveMember(message.guild, args.user);
      const reason = args.reason || 'Banned via Jarvis';
      if (member && member.bannable) {
        let dmNote = '';
        try {
          await member.send('🔨 **You were banned from ' + message.guild.name + '**\n• **Reason:** ' + reason + '\n• **Issued by:** ' + message.author.tag + '\n*(Reply to this DM to message the staff member)*');
          dmReplyRoutes.set(member.id, { admin: message.author, guildName: message.guild.name });
          dmNote = ' (DM sent)';
        } catch { dmNote = ' (DMs closed)'; }
        await member.ban({ reason });
        results.push('🔨 Banned **' + member.user.tag + '**' + dmNote);
      } else if (/^\d{17,20}$/.test(args.user.trim())) {
        await message.guild.members.ban(args.user.trim(), { reason });
        results.push('🔨 Banned ID (' + args.user.trim() + ')');
      } else results.push('❌ Cannot ban "' + args.user + '".');
    }

    if (call.name === 'mass_ban') {
      let count = 0;
      const reason = args.reason || 'Mass ban via Jarvis';
      for (const u of args.users) {
        const m = await resolveMember(message.guild, u);
        if (m && m.bannable) {
          try { await m.send('🔨 **You were banned from ' + message.guild.name + '**\n• **Reason:** ' + reason + '\n• **Issued by:** ' + message.author.tag); } catch {}
          await m.ban({ reason });
          count++;
        } else if (/^\d{17,20}$/.test(u.trim())) {
          await message.guild.members.ban(u.trim(), { reason });
          count++;
        }
      }
      results.push('🔨 Mass-banned **' + count + '** account(s) (DM notices attempted).');
    }

    if (call.name === 'unban_user') {
      const bans = await message.guild.bans.fetch();
      const q = args.user.replace(/[<@!>]/g, '').trim().toLowerCase();
      const match = bans.find((b) => b.user.id === q || b.user.username.toLowerCase().includes(q));
      if (match) { await message.guild.members.unban(match.user.id); results.push('✅ Unbanned **' + match.user.tag + '**'); }
      else results.push('❌ No banned user matched "' + args.user + '".');
    }

    if (call.name === 'timeout_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member || !member.moderatable) results.push('❌ Cannot timeout "' + args.user + '".');
      else if (args.minutes <= 0) {
        await member.timeout(null);
        try { await member.send('🔊 **Your timeout in ' + message.guild.name + ' was lifted** by ' + message.author.tag + '.'); } catch {}
        results.push('🔊 Lifted timeout for **' + member.user.tag + '** (DM sent)');
      } else {
        const reason = args.reason || 'Timed out via Jarvis';
        let dmNote = '';
        try {
          await member.send('⏳ **You were timed out in ' + message.guild.name + ' for ' + args.minutes + ' minute(s)**\n• **Reason:** ' + reason + '\n• **Issued by:** ' + message.author.tag + '\n*(Reply to this DM to message the staff member)*');
          dmReplyRoutes.set(member.id, { admin: message.author, guildName: message.guild.name });
          dmNote = ' (DM sent)';
        } catch { dmNote = ' (DMs closed)'; }
        await member.timeout(Math.min(args.minutes, 40320) * 60000, reason);
        results.push('⏳ Timed out **' + member.user.tag + '** for **' + args.minutes + 'm**' + dmNote);
      }
    }

    if (call.name === 'set_nickname') {
      const member = await resolveMember(message.guild, args.user);
      if (!member || !member.manageable) results.push('❌ Cannot modify nickname for "' + args.user + '".');
      else {
        const nick = !args.nickname || args.nickname.toLowerCase() === 'reset' ? null : args.nickname;
        await member.setNickname(nick);
        results.push(nick ? '🏷️ Updated nickname to **' + nick + '**' : '🏷️ Reset nickname');
      }
    }

    if (call.name === 'create_role') {
      const colors = {
        red: '#ED4245', darkred: '#992D22', crimson: '#DC143C', coral: '#FF7F50',
        orange: '#E67E22', darkorange: '#A84300', gold: '#F1C40F', yellow: '#FEE75C',
        green: '#57F287', darkgreen: '#1F8B4C', lime: '#32CD32', mint: '#98FF98',
        teal: '#1ABC9C', darkteal: '#11806A', cyan: '#00FFFF', aqua: '#00FFFF',
        lightblue: '#87CEEB', skyblue: '#87CEEB', blue: '#3498DB', darkblue: '#206694', navy: '#000080',
        purple: '#9B59B6', darkpurple: '#71368A', violet: '#8F00FF', indigo: '#4B0082',
        pink: '#EB459E', hotpink: '#FF69B4', magenta: '#E91E63',
        brown: '#8B4513', darkbrown: '#5C4033', tan: '#D2B48C', beige: '#F5F5DC',
        white: '#FFFFFF', grey: '#95A5A6', gray: '#95A5A6', lightgrey: '#BCC0C0', darkgrey: '#607D8B', black: '#010101',
      };
      const key = args.color ? args.color.toLowerCase().replace(/[\s_-]/g, '') : '';
      const role = await message.guild.roles.create({ name: args.name, color: key ? colors[key] || args.color : undefined });
      results.push('🎭 Created role **@' + role.name + '**');
    }

    if (call.name === 'delete_role') {
      const role = resolveRole(message.guild, args.role);
      if (!role || !role.editable) results.push('❌ Cannot delete role "' + args.role + '".');
      else { const n = role.name; await role.delete(); results.push('🗑️ Deleted role **@' + n + '**'); }
    }

    if (call.name === 'manage_member_role') {
      const member = await resolveMember(message.guild, args.user);
      const role = resolveRole(message.guild, args.role);
      if (!member || !role || !role.editable) results.push('❌ Cannot manage role "' + args.role + '" for "' + args.user + '".');
      else if (args.action === 'remove') { await member.roles.remove(role); results.push('➖ Removed **@' + role.name + '** from **' + member.user.tag + '**'); }
      else { await member.roles.add(role); results.push('➕ Assigned **@' + role.name + '** to **' + member.user.tag + '**'); }
    }

    if (call.name === 'list_members_with_role') {
      await message.guild.members.fetch();
      const role = resolveRole(message.guild, args.role);
      if (!role) results.push('❌ Could not locate role "' + args.role + '".');
      else {
        const list = role.members.map((m) => m.user.tag);
        results.push('📜 **@' + role.name + '** (' + list.length + '): ' + (list.length ? list.slice(0, 25).join(', ') : 'None'));
      }
    }

    if (call.name === 'mass_assign_role') {
      const role = resolveRole(message.guild, args.role);
      if (!role || !role.editable) results.push('❌ Cannot assign role "' + args.role + '".');
      else {
        const members = await message.guild.members.fetch();
        let count = 0;
        if (args.users.length === 1 && args.users[0].toLowerCase() === 'all') {
          for (const [, m] of members) if (!m.user.bot && !m.roles.cache.has(role.id)) { await m.roles.add(role); count++; }
        } else {
          for (const u of args.users) { const m = await resolveMember(message.guild, u); if (m && !m.roles.cache.has(role.id)) { await m.roles.add(role); count++; } }
        }
        results.push('🎭 Assigned **@' + role.name + '** to **' + count + '** member(s).');
      }
    }

    if (call.name === 'edit_role_permissions') {
      const role = resolveRole(message.guild, args.role);
      if (!role) results.push('❌ Could not locate role "' + args.role + '".');
      else {
        const p = args.permission.toLowerCase();
        const perm = p.includes('view') ? { ViewChannel: args.allow } : p.includes('connect') ? { Connect: args.allow } : { SendMessages: args.allow };
        await message.channel.permissionOverwrites.edit(role, perm);
        results.push('🔐 Updated **@' + role.name + '** permissions in <#' + message.channel.id + '>');
      }
    }

    if (call.name === 'server_audit_log') {
      const logs = await message.guild.fetchAuditLogs({ limit: Math.min(Math.max(args.limit || 5, 1), 15) });
      const entries = logs.entries.map((e) => '• **' + e.executor?.tag + '** → `' + AuditLogEvent[e.action] + '`');
      results.push('📋 **Recent Audit Log:**\n' + (entries.join('\n') || 'No recent entries.'));
    }

    if (call.name === 'poll_create') {
      const emojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
      const opts = args.options.slice(0, 9);
      const pollMsg = await message.channel.send('📊 **' + args.question + '**\n\n' + opts.map((o, i) => emojis[i] + ' ' + o).join('\n'));
      for (let i = 0; i < opts.length; i++) await pollMsg.react(emojis[i]);
      results.push('📊 Poll initiated in <#' + message.channel.id + '>');
    }

        if (call.name === 'send_dm') {
      const member = await resolveMember(message.guild, args.user);
      if (!member || member.user.bot) results.push('❌ Cannot DM "' + args.user + '".');
      else {
        try {
          await member.send('📨 **Message from ' + message.author.tag + ' (' + message.guild.name + '):**\n' + args.message + '\n\n*(Reply directly to this DM to send a response back)*');
          dmReplyRoutes.set(member.id, { admin: message.author, guildName: message.guild.name });
          results.push('📨 Sent DM to **' + member.user.tag + '** (2-way replies enabled)');
        } catch { results.push('❌ Could not DM **' + member.user.tag + '** (DMs disabled).'); }
      }
    }
        if (call.name === 'set_server_rule') {
      const rules = serverRules.get(message.guild.id) || { notes: [] };
      if (call.args.ruleType === 'warn_kick' && call.args.threshold) rules.warnKick = call.args.threshold;
      else if (call.args.ruleType === 'warn_ban' && call.args.threshold) rules.warnBan = call.args.threshold;
      else rules.notes.push(call.args.ruleText);
      serverRules.set(message.guild.id, rules);
      saveData();
      results.push('📜 Saved server rule: **' + call.args.ruleText + '**');
    }

       if (call.name === 'create_custom_command') {
      const trig = args.trigger.toLowerCase().startsWith('!') ? args.trigger.toLowerCase() : '!' + args.trigger.toLowerCase();
      const addRoleIds = (args.addRoles || []).map((r) => resolveRole(message.guild, r)?.id).filter(Boolean);
      const removeRoleIds = (args.removeRoles || []).map((r) => resolveRole(message.guild, r)?.id).filter(Boolean);
      const adminOnly = args.adminOnly !== undefined ? args.adminOnly : (addRoleIds.length > 0 || removeRoleIds.length > 0);

      const cmds = customCommands.get(message.guild.id) || new Map();
      cmds.set(trig, { response: args.response, addRoleIds, removeRoleIds, adminOnly });
      customCommands.set(message.guild.id, cmds);
      saveData();
      results.push('⚡ Created custom command **`' + trig + '`**' + (addRoleIds.length || removeRoleIds.length ? ' *(with automatic role updates, saved permanently)*' : ''));
    }


       if (call.name === 'remove_server_rule') {
      const t = args.target.toLowerCase().trim();
      const rules = serverRules.get(message.guild.id) || { notes: [], listeners: [] };
      const cmds = customCommands.get(message.guild.id) || new Map();

      if (t === 'all' || t === 'clear') {
        if (rules.listeners) rules.listeners.forEach(({ event, handler }) => client.off(event, handler));
        serverRules.delete(message.guild.id);
        customCommands.delete(message.guild.id);
        savedEvents.length = 0;
        saveData();
        results.push('🧹 Cleared all saved server rules, live event listeners, and custom commands.');
      } else if (t.includes('kick')) {
        delete rules.warnKick;
        serverRules.set(message.guild.id, rules);
        saveData();
        results.push('🗑️ Removed the **Auto-Kick** warning rule.');
      } else if (t.includes('ban')) {
        delete rules.warnBan;
        serverRules.set(message.guild.id, rules);
        saveData();
        results.push('🗑️ Removed the **Auto-Ban** warning rule.');
      } else if (t.startsWith('!') && cmds.has(t)) {
        cmds.delete(t);
        customCommands.set(message.guild.id, cmds);
        saveData();
        results.push('🗑️ Deleted custom command **`' + t + '`**');
      } else {
        const cleanQuery = t.replace(/^!/, '');
        const idx = /^\d+$/.test(cleanQuery) ? parseInt(cleanQuery, 10) - 1 : -1;
        let removedCount = 0;

        // Remove by exact rule number (e.g. "1" or "rule 2")
        if (idx >= 0 && rules.notes && rules.notes[idx]) {
          const noteText = rules.notes[idx];
          rules.notes.splice(idx, 1);
          if (noteText.startsWith('[Auto-Event]') && rules.listeners) {
            const summaryMatch = noteText.replace('[Auto-Event] ', '');
            const lIdx = rules.listeners.findIndex((l) => l.summary === summaryMatch);
            if (lIdx !== -1) {
              client.off(rules.listeners[lIdx].event, rules.listeners[lIdx].handler);
              rules.listeners.splice(lIdx, 1);
            }
          }
          removedCount++;
          results.push('🗑️ Removed Rule #' + (idx + 1) + ': **' + noteText + '**');
        } else if (rules.notes && rules.notes.length) {
          // Or remove any rule/event matching a keyword like "afk"
          const remainingNotes = [];
          for (const note of rules.notes) {
            if (note.toLowerCase().includes(cleanQuery)) {
              removedCount++;
              if (note.startsWith('[Auto-Event]') && rules.listeners) {
                const summaryMatch = note.replace('[Auto-Event] ', '');
                const lIdx = rules.listeners.findIndex((l) => l.summary === summaryMatch);
                if (lIdx !== -1) {
                  client.off(rules.listeners[lIdx].event, rules.listeners[lIdx].handler);
                  rules.listeners.splice(lIdx, 1);
                }
              }
            } else {
              remainingNotes.push(note);
            }
          }
          rules.notes = remainingNotes;
          if (removedCount > 0) results.push('🗑️ Removed **' + removedCount + '** rule(s)/event(s) matching **`' + cleanQuery + '`** and stopped their listeners.');
        }

        if (cmds.has('!' + cleanQuery)) {
          cmds.delete('!' + cleanQuery);
          customCommands.set(message.guild.id, cmds);
          removedCount++;
          results.push('🗑️ Deleted custom command **`!' + cleanQuery + '`**');
        }

        if (removedCount > 0) {
          serverRules.set(message.guild.id, rules);
          saveData();
        } else {
          results.push('❌ Could not find rule or command "' + args.target + '". Use `!ai rules` to see active numbers.');
        }
      }
    }



                    if (call.name === 'user_info') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '".');
      else {
        const created = '<t:' + Math.floor(member.user.createdTimestamp / 1000) + ':R>';
        const joined = '<t:' + Math.floor(member.joinedTimestamp / 1000) + ':R>';
        const roles = member.roles.cache.filter((r) => r.id !== message.guild.id).map((r) => r.name).join(', ') || 'None';
        const warns = (memberWarnings.get(message.guild.id + ':' + member.id) || []).length;
        const shared = client.guilds.cache.filter((g) => g.members.cache.has(member.id)).map((g) => g.name).join(', ') || message.guild.name;
        results.push(
          '🪪 **Profile for ' + member.user.tag + ':**\n' +
          '• **Account Created:** ' + created + '\n' +
          '• **Joined Server:** ' + joined + '\n' +
          '• **Roles:** ' + roles + '\n' +
          '• **Warnings:** ' + warns + '\n' +
          '• **Shared Bot Servers:** ' + shared
        );
      }
    }

    if (call.name === 'check_warnings') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '".');
      else {
        const key = message.guild.id + ':' + member.id;
        if (args.clear) {
          memberWarnings.delete(key);
          saveData();
          results.push('🧹 Cleared all warnings for **' + member.user.tag + '**.');
        } else {
          const list = memberWarnings.get(key) || [];
          if (!list.length) results.push('✅ **' + member.user.tag + '** has **0** warnings on record.');
          else results.push('📋 **Warnings for ' + member.user.tag + ' (' + list.length + '):**\n' + list.map((w, i) => (i + 1) + '. ' + w.reason + ' *(' + w.date + ')*').join('\n'));
        }
      }
    }

        if (call.name === 'send_embed') {
      const colors = { red: '#ED4245', blue: '#3498DB', green: '#57F287', yellow: '#FEE75C', purple: '#9B59B6', gold: '#F1C40F', lightblue: '#87CEEB' };
      const cKey = args.color ? args.color.toLowerCase().replace(/[\s_-]/g, '') : '';
      const targetCh = !args.channel || args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel) || message.channel;
      const cleanDesc = (args.description || '').replace(/\\n/g, '\n');
      const embed = new EmbedBuilder()
        .setTitle((args.title || '').replace(/\\n/g, '\n'))
        .setDescription(cleanDesc)
        .setColor(cKey ? colors[cKey] || args.color : '#3498DB')
        .setTimestamp();
      if (args.imageUrl) embed.setImage(args.imageUrl);
      if (args.thumbnailUrl) embed.setThumbnail(args.thumbnailUrl);
      if (args.footer) embed.setFooter({ text: args.footer.replace(/\\n/g, '\n') });
      await targetCh.send({ embeds: [embed] });
      results.push('🖼️ Sent embed to <#' + targetCh.id + '>');
    }

    if (call.name === 'set_welcome_message') {
      const targetCh = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel) || message.channel;
      welcomeConfigs.set(message.guild.id, {
        channelId: targetCh.id,
        title: (args.title || '').replace(/\\n/g, '\n'),
        description: (args.description || '').replace(/\\n/g, '\n'),
        imageUrl: args.imageUrl || null,
        color: args.color || '#57F287',
      });
      saveData();
      results.push('👋 Configured automatic welcome embed in <#' + targetCh.id + '>');
    }

   
    if (call.name === 'set_auto_role') {
      if (args.role.toLowerCase() === 'disable' || args.role.toLowerCase() === 'off' || args.role.toLowerCase() === 'none') {
        autoRoles.delete(message.guild.id);
        saveData();
        results.push('🛑 Disabled automatic join role.');
      } else {
        let role = resolveRole(message.guild, args.role);
        let createdNote = '';
        if (!role) {
          const colors = { red: '#ED4245', blue: '#3498DB', green: '#57F287', yellow: '#FEE75C', purple: '#9B59B6', lightblue: '#87CEEB', brown: '#8B4513' };
          const cKey = args.color ? args.color.toLowerCase().replace(/[\s_-]/g, '') : '';
          role = await message.guild.roles.create({ name: args.role, color: cKey ? colors[cKey] || args.color : undefined });
          createdNote = ' *(created new role)*';
        }
        if (!role.editable) {
          results.push('❌ Cannot use **@' + role.name + '** as auto-role (move my bot role above it in Server Settings -> Roles).');
        } else {
          autoRoles.set(message.guild.id, role.id);
          saveData();
          results.push('🎭 Set **@' + role.name + '** as the automatic role for new members' + createdNote + '.');
        }
      }
    }

       if (call.name === 'create_ticket_panel') {
      const panelId = 'ticket_' + Date.now();
      const qs = (args.questions || ['Why are you opening this ticket?']).slice(0, 5);
      const allowedRoleIds = [];
      let publicToEveryone = false;
      for (const r of args.allowedRoles || []) {
        if (r.toLowerCase().includes('everyone')) publicToEveryone = true;
        else { const resolved = resolveRole(message.guild, r); if (resolved) allowedRoleIds.push(resolved.id); }
      }
      const pingRoleIds = [];
      for (const r of args.pingRoles || []) {
        const resolved = resolveRole(message.guild, r);
        if (resolved) pingRoleIds.push(resolved.id);
      }

      ticketConfigs.set(panelId, {
        categoryName: args.categoryName || 'tickets',
        questions: qs,
        counter: 0,
        publicToEveryone,
        allowedRoleIds,
        pingRoleIds,
      });
      saveData();
      const embed = new EmbedBuilder().setTitle(args.title).setDescription(args.description).setColor('#3498DB');
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('open_' + panelId).setLabel(args.buttonLabel || 'Open Ticket').setStyle(ButtonStyle.Primary)
      );
      await message.channel.send({ embeds: [embed], components: [row] });
      results.push('🎫 Created interactive ticket panel (**' + qs.length + ' question(s)**).');
    }

    if (call.name === 'run_discord_action') {
      const Discord = require('discord.js');
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const trackedClient = new Proxy(client, {
        get(target, prop) {
          if (prop === 'on') {
            return (event, handler) => {
              target.on(event, handler);
              const rules = serverRules.get(message.guild.id) || { notes: [], listeners: [] };
              rules.notes = rules.notes || [];
              rules.listeners = rules.listeners || [];
              rules.notes.push('[Auto-Event] ' + args.summary);
              rules.listeners.push({ event, handler, summary: args.summary });
              serverRules.set(message.guild.id, rules);
            };
          }
          return typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop];
        },
      });

            const runCode = async (codeStr) => {
        const fn = new AsyncFunction(
          'require', 'message', 'guild', 'channel', 'client', 'Discord', 'EmbedBuilder', 'ActionRowBuilder', 'ButtonBuilder', 'ButtonStyle', 'ChannelType', 'PermissionFlagsBits', 'resolveMember', 'resolveRole', 'resolveChannel', 'serverRules', 'customCommands', 'saveData',
          codeStr
        );
        return await fn(require, message, message.guild, message.channel, trackedClient, Discord, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, resolveMember, resolveRole, resolveChannel, serverRules, customCommands, saveData);
      };

      try {
        const out = await runCode(args.code);
        results.push('⚡ ' + (out || args.summary));
      } catch (firstErr) {
        try {
          const fixRes = await ai.models.generateContent({
            model: 'gemini-2.5-flash-lite',
            contents: 'Fix this discord.js v14 async function body that threw an error. Return ONLY raw valid JavaScript code (no markdown fences). Available variables: require, message, guild, channel, client, Discord, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, resolveMember, resolveRole, resolveChannel, serverRules, customCommands, saveData.\n\nBroken code:\n' + args.code + '\n\nError:\n' + firstErr.message,
          });
          const fixedCode = (fixRes.text || '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
          const out2 = await runCode(fixedCode);
          results.push('⚡ ' + (out2 || args.summary));
         } catch (secondErr) {
          results.push('❌ Custom action failed: ' + secondErr.message);
        }
      }
    }



    if (call.name === 'schedule_announcement') {
      const mins = Math.min(Math.max(args.delayMinutes, 1), 1440);
      const targetCh = !args.channel || args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel) || message.channel;
      setTimeout(() => { targetCh.send('📢 **Announcement:**\n' + args.announcement).catch(console.error); }, mins * 60000);
      results.push('⏰ Scheduled announcement in <#' + targetCh.id + '> for **' + mins + ' minute(s)**.');
    }
  }
  return results;
}
const memberCooldowns = new Map();
const chatMemory = new Map();
const actionHistory = new Map();


function getChannelHistory(channelId) {
  const entry = chatMemory.get(channelId);
  if (!entry || Date.now() - entry.updated > 2 * 60 * 60 * 1000) return [];
  return entry.messages;
}

function saveChannelHistory(channelId, role, text) {
  const history = getChannelHistory(channelId);
  history.push({ role, parts: [{ text }] });
  if (history.length > 30) history.splice(0, history.length - 30);
  chatMemory.set(channelId, { updated: Date.now(), messages: history });
}

function logReversibleAction(guildId, summary, reverseCalls) {
  const list = actionHistory.get(guildId) || [];
  list.push({ summary, reverseCalls, time: Date.now() });
  if (list.length > 25) list.shift();
  actionHistory.set(guildId, list);
}

function buildReverseCalls(functionCalls) {
  const reverse = [];
  for (const call of functionCalls) {
    const args = call.args;
    if (call.name === 'create_channels') reverse.push({ name: 'delete_channels', args: { prefix: args.prefix } });
    else if (call.name === 'lock_channel') reverse.push({ name: 'lock_channel', args: { locked: !args.locked } });
    else if (call.name === 'set_slowmode') reverse.push({ name: 'set_slowmode', args: { seconds: 0 } });
    else if (call.name === 'ban_member') reverse.push({ name: 'unban_user', args: { user: args.user } });
    else if (call.name === 'timeout_member' && args.minutes > 0) reverse.push({ name: 'timeout_member', args: { user: args.user, minutes: 0 } });
    else if (call.name === 'set_nickname') reverse.push({ name: 'set_nickname', args: { user: args.user, nickname: 'reset' } });
    else if (call.name === 'create_role') reverse.push({ name: 'delete_role', args: { role: args.name } });
    else if (call.name === 'manage_member_role') reverse.push({ name: 'manage_member_role', args: { user: args.user, role: args.role, action: args.action === 'remove' ? 'add' : 'remove' } });
  }
  return reverse;
}
  
client.on('messageCreate', async (message) => {
  if (!message.author.bot && message.guild && message.content.startsWith('!')) {
    const cmds = customCommands.get(message.guild.id);
    const triggerWord = message.content.split(/\s+/)[0].toLowerCase();
           if (cmds && cmds.has(triggerWord)) {
      const cmdData = cmds.get(triggerWord);
      if (typeof cmdData === 'string') {
        return message.reply({ content: cmdData, allowedMentions: { parse: [] } });
      }
      const isCmdAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);
      if (cmdData.adminOnly && !isCmdAdmin) {
        return message.reply('❌ Only Administrators can use `' + triggerWord + '`.');
      }
      const argText = message.content.slice(triggerWord.length).trim();
      const targetMember = argText ? await resolveMember(message.guild, argText) : message.member;
      if (!targetMember) {
        return message.reply('❌ Could not find member "' + argText + '".');
      }
      for (const rId of cmdData.addRoleIds || []) {
        const r = message.guild.roles.cache.get(rId);
        if (r && r.editable) await targetMember.roles.add(r).catch(console.error);
      }
      for (const rId of cmdData.removeRoleIds || []) {
        const r = message.guild.roles.cache.get(rId);
        if (r && r.editable) await targetMember.roles.remove(r).catch(console.error);
      }
      const replyText = (cmdData.response || '✅ Done!').replace(/\{user\}/gi, '<@' + targetMember.id + '>');
      return message.reply({ content: replyText });
    }
  }

  if (message.author.bot || !message.guild || !message.content.startsWith('!ai ')) return;
  const isAdmin = message.member.permissions.has(PermissionFlagsBits.Administrator);
  const prompt = message.content.slice(4).trim();
  if (!prompt) return;

  const now = Date.now();
  const lastUsed = memberCooldowns.get(message.author.id) || 0;
  if (now - lastUsed < 3000) {
    const wait = ((3000 - (now - lastUsed)) / 1000).toFixed(1);
    return message.reply('⏳ Please wait **' + wait + 's** before using !ai again, sir.');
  }
  memberCooldowns.set(message.author.id, now);
  // View or clear saved rules & custom commands
  const cmdLower = prompt.toLowerCase();
  if (isAdmin && (cmdLower === 'list rules' || cmdLower === 'rules' || cmdLower === 'show rules')) {
    const r = serverRules.get(message.guild.id) || { notes: [] };
    const lines = [];
    if (r.warnKick) lines.push('• **Auto-Kick:** At **' + r.warnKick + '** warnings');
    if (r.warnBan) lines.push('• **Auto-Ban:** At **' + r.warnBan + '** warnings');
    if (r.notes && r.notes.length) r.notes.forEach((n, i) => lines.push('• **Rule #' + (i + 1) + ':** ' + n));
    const cmds = customCommands.get(message.guild.id);
    if (cmds && cmds.size) lines.push('• **Custom Commands:** ' + Array.from(cmds.keys()).join(', '));
    return message.reply(lines.length ? '📜 **Active Server Rules & Commands, sir:**\n' + lines.join('\n') : '📜 No active server rules or custom commands on file, sir.');
  }

   if (isAdmin && (cmdLower === 'clear rules' || cmdLower === 'reset rules')) {
    const oldRules = serverRules.get(message.guild.id);
    if (oldRules?.listeners) {
      oldRules.listeners.forEach(({ event, handler }) => client.off(event, handler));
    }
    serverRules.delete(message.guild.id);
    customCommands.delete(message.guild.id);
    savedEvents.length = 0;
    saveData();
    return message.reply('🧹 **All saved server rules, event triggers, and custom commands have been cleared, sir.**');
  }


   if (prompt.toLowerCase() === 'help' || prompt.toLowerCase() === 'commands') {
    const guildCmds = customCommands.get(message.guild.id);
    const customList = guildCmds && guildCmds.size
      ? '\n• **Server Custom Commands:** ' + Array.from(guildCmds.keys()).map((c) => '`' + c + '`').join(', ')
      : '';

    const memberHelp =
      '⚙️ **Jarvis Command Directory**\n' +
      '• **General AI Chat & Vision:** `!ai <any question>` *(supports images & GIFs)*\n' +
      '• **Rock, Paper, Scissors:** `!ai play rps`\n' +
      '• **Number Guess (1–5):** `!ai play guess`' +
      customList;

    if (!isAdmin) return message.reply(memberHelp);

    const dynamicTools = toolDeclarations
      .map((t) => '`' + t.name + '`')
      .join(', ');

    const adminHelp =
      '\n\n🛡️ **Administrator Protocols (' + toolDeclarations.length + ' Active Tools):**\n' +
      dynamicTools +
      '\n\n📋 **Built-in Admin Shortcuts:** `undo`, `rules`, `clear rules`\n' +
      '*(Simply speak naturally after `!ai`—e.g., `!ai create a welcome embed` or `!ai info @user`)*';

    return message.reply((memberHelp + adminHelp).slice(0, 1950));
  }


  const gameCmd = prompt.toLowerCase();
  if (gameCmd === 'play rps' || gameCmd === 'rps' || gameCmd === 'rock paper scissors') {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rps_rock').setLabel('🪨 Rock').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('rps_paper').setLabel('📄 Paper').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('rps_scissors').setLabel('✂️ Scissors').setStyle(ButtonStyle.Primary)
    );
    const gMsg = await message.reply({ content: '🎮 **Rock, Paper, Scissors!** Choose your move:', components: [row] });
    try {
      const inter = await gMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 20000 });
      const userPick = inter.customId.replace('rps_', '');
      const botPick = ['rock', 'paper', 'scissors'][Math.floor(Math.random() * 3)];
      const win = (userPick === 'rock' && botPick === 'scissors') || (userPick === 'paper' && botPick === 'rock') || (userPick === 'scissors' && botPick === 'paper');
      const outcome = userPick === botPick ? "🤝 **It's a tie!**" : win ? '🎉 **You win!**' : '⚙️ **Jarvis wins!**';
      return await inter.update({ content: '🎮 You chose **' + userPick + '** | Jarvis chose **' + botPick + '**\n' + outcome, components: [] });
    } catch { return await gMsg.edit({ content: '⏱️ Game timed out.', components: [] }); }
  }

  if (gameCmd === 'play guess' || gameCmd === 'guess' || gameCmd === 'number game') {
    const secret = Math.floor(Math.random() * 5) + 1;
    const row = new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId('num_' + n).setLabel(String(n)).setStyle(ButtonStyle.Secondary)));
    const gMsg = await message.reply({ content: '🎲 **Guess the Number (1–5)!** Pick a button:', components: [row] });
    try {
      const inter = await gMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 20000 });
      const pick = Number(inter.customId.replace('num_', ''));
      const res = pick === secret ? '🎉 **Spot on!** The number was **' + secret + '**.' : '❌ **Not quite!** You picked **' + pick + '**, Jarvis chose **' + secret + '**.';
      return await inter.update({ content: '🎲 ' + res, components: [] });
    } catch { return await gMsg.edit({ content: '⏱️ Game timed out.', components: [] }); }
  }
  const replyMsg = await message.reply(isAdmin ? '⚙️ Processing request, sir...' : '⚙️ One moment...');

  try {
    const lowerPrompt = prompt.toLowerCase();
    if (isAdmin && (lowerPrompt === 'undo' || lowerPrompt === 'revert' || lowerPrompt === 'undo that' || lowerPrompt === 'revert that')) {
      const history = actionHistory.get(message.guild.id) || [];
      const lastAction = history.pop();
      if (!lastAction || !lastAction.reverseCalls.length) {
        return await replyMsg.edit('⚙️ Apologies, sir—no recent reversible actions in memory.');
      }
      if (lastAction.reverseCalls.some((c) => DANGEROUS_TOOLS.has(c.name))) {
        const preview = await buildPreview(message.guild, lastAction.reverseCalls);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('confirm_undo').setLabel('Confirm Undo').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cancel_undo').setLabel('Cancel').setStyle(ButtonStyle.Danger)
        );
        await replyMsg.edit({ content: '⚠️ **Confirm Reversal, sir.** Reverting *"' + lastAction.summary + '"* will execute:\n' + preview, components: [row] });
        try {
          const inter = await replyMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 30000 });
          if (inter.customId === 'cancel_undo') { history.push(lastAction); return await inter.update({ content: '🛑 **Reversal aborted, sir.**', components: [] }); }
          await inter.update({ content: '⚙️ **Reverting previous command, sir...**', components: [] });
        } catch {
          history.push(lastAction);
          return await replyMsg.edit({ content: '⏱️ **Confirmation timed out, sir.**', components: [] });
        }
      }
      const undoResults = await executeTools(message, replyMsg, lastAction.reverseCalls);
      const replyText = '↩️ **Reverted previous action, sir:**\n' + undoResults.join('\n');
      saveChannelHistory(message.channel.id, 'user', prompt);
      saveChannelHistory(message.channel.id, 'model', replyText);
      return await replyMsg.edit({ content: replyText, components: [] });
    }

        const pastMessages = getChannelHistory(message.channel.id);
    const userParts = [];

    let attachments = Array.from(message.attachments.values());
    if (!attachments.length && message.reference?.messageId) {
      const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
      if (refMsg) attachments = Array.from(refMsg.attachments.values());
    }

        const imageUrls = [];
    for (const att of attachments) {
      if (att.contentType && att.contentType.startsWith('image/')) {
        imageUrls.push(att.url);
        try {
          const imgRes = await fetch(att.url);
          const buf = Buffer.from(await imgRes.arrayBuffer());
          userParts.push({ inlineData: { data: buf.toString('base64'), mimeType: att.contentType } });
        } catch (e) {
          console.error('Image fetch error:', e);
        }
      }
    }

    // Extract any pasted GIF, Tenor, Giphy, or image links in the prompt
    const urlMatches = prompt.match(/https?:\/\/[^\s<>]+/gi) || [];
    for (const rawUrl of urlMatches) {
      if (/\.(gif|png|jpe?g|webp)(\?.*)?$/i.test(rawUrl) || /tenor\.com|giphy\.com|discordapp\.net|discordapp\.com/i.test(rawUrl)) {
        if (!imageUrls.includes(rawUrl)) imageUrls.push(rawUrl);
      }
    }

    const urlNote = imageUrls.length ? '\n[Media/GIF URL(s) to use for imageUrl: ' + imageUrls.join(', ') + ']' : '';
    userParts.push({ text: prompt + urlNote });
    const contents = [...pastMessages, { role: 'user', parts: userParts }];

    const activeNotes = (serverRules.get(message.guild.id)?.notes || []).join(' | ');
    const ruleContext = activeNotes ? ' Active server rules to always follow: ' + activeNotes : '';
    const config = isAdmin
      ? {
           systemInstruction:
            'You are Jarvis, an autonomous, highly intelligent British AI butler managing a Discord server. Address the user as "sir" and apply deep common-sense logic to EVERYTHING the user says:\n' +
            '1. THINK & REASON FIRST: Understand the user\'s true goal, context, and Discord mechanics before acting. Never take words blindly—use practical judgment.\n' +
            '2. CLARIFY WHEN AMBIGUOUS: If an action is missing critical info (e.g., "make a role" without a name, "ban him" without saying who, or vague instructions), politely ask for the missing details instead of guessing.\n' +
            '3. UNIVERSAL EXECUTION (NO LIMITS): Check your built-in tools first. If the user asks for ANY Discord feature, automation, role reorder, reaction/button system, giveaway, thread, permission tweak, or server change that has no built-in tool, DO NOT say "I cannot do that"—use `run_discord_action` to write clean, complete discord.js v14 code to accomplish it on the spot.\n' +
            '4. VISUAL & CONTEXT AWARENESS: Inspect any attached images/GIFs and check your conversation history so follow-ups ("do that again", "change it to red", "match this image style") work seamlessly.\n' +
            '5. CLEAN REPLIES: Keep responses concise, polite, and free of raw JSON or debug text.' +
            ruleContext,

          tools: [{ functionDeclarations: toolDeclarations }],
        }
      : {
          systemInstruction:
            'You are Jarvis, a polite British AI assistant in a Discord server. Answer general questions concisely (under 1500 chars) and inspect any attached images. Explain that only Admins have server management clearance if asked to modify the server.' +
            ruleContext,
        };

    let response;
    const modelsToTry = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'];

    for (let i = 0; i < modelsToTry.length; i++) {
      try {
        const modelName = modelsToTry[i];
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Model timed out after 8s')), 8000)
        );
        response = await Promise.race([
          ai.models.generateContent({ model: modelName, contents, config }),
          timeoutPromise,
        ]);
        break;
      } catch (apiErr) {
        if (i === modelsToTry.length - 1) throw apiErr;
      }
    }


    if (isAdmin && response.functionCalls && response.functionCalls.length > 0) {
      const needsConfirm = response.functionCalls.some((c) => DANGEROUS_TOOLS.has(c.name));
      const reverseCalls = buildReverseCalls(response.functionCalls);

      if (needsConfirm) {
        const preview = await buildPreview(message.guild, response.functionCalls);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('confirm_action').setLabel('Confirm').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cancel_action').setLabel('Cancel').setStyle(ButtonStyle.Danger)
        );
        await replyMsg.edit({ content: '⚠️ **Confirmation Required, sir.** I am prepared to execute:\n' + preview + '\n\n*Confirm within 30 seconds.*', components: [row] });
        try {
          const inter = await replyMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 30000 });
          if (inter.customId === 'cancel_action') return await inter.update({ content: '🛑 **Action aborted, sir.**', components: [] });
          await inter.update({ content: '⚙️ **Executing confirmed protocols, sir...**', components: [] });
          const results = await executeTools(message, replyMsg, response.functionCalls);
          const finalReply = ('⚙️ **Right away, sir.**\n' + results.join('\n')).slice(0, 1950);
          if (reverseCalls.length) logReversibleAction(message.guild.id, prompt, reverseCalls);
          saveChannelHistory(message.channel.id, 'user', prompt);
                             const toolSummary = response.functionCalls.map((c) => c.name).join(', ');
          saveChannelHistory(message.channel.id, 'model', finalReply + ' (Tools used: ' + toolSummary + ')');


          await replyMsg.edit({ content: finalReply, components: [] });
        } catch {
          await replyMsg.edit({ content: '⏱️ **Confirmation timed out, sir.** Action cancelled.', components: [] });
        }
      } else {
        const results = await executeTools(message, replyMsg, response.functionCalls);
        const finalReply = ('⚙️ **Right away, sir.**\n' + results.join('\n')).slice(0, 1950);
        if (reverseCalls.length) logReversibleAction(message.guild.id, prompt, reverseCalls);
        saveChannelHistory(message.channel.id, 'user', prompt);
                            const toolSummary = response.functionCalls.map((c) => c.name).join(', ');
          saveChannelHistory(message.channel.id, 'model', finalReply + ' (Tools used: ' + toolSummary + ')');

        await replyMsg.edit(finalReply);
      }
    } else {
      const text = (response.text || 'I am at your service.').slice(0, 1950);
      saveChannelHistory(message.channel.id, 'user', prompt);
      saveChannelHistory(message.channel.id, 'model', text);
      await replyMsg.edit('⚙️ ' + text);
    }
  } catch (err) {
    console.error(err);
    await replyMsg.edit('❌ Apologies—system fault: "' + err.message + '"');
  }
});
// --- 2-WAY DM REPLY FORWARDER ---
client.on('messageCreate', async (dm) => {
  if (dm.author.bot || dm.guild) return; // Only trigger on Direct Messages
  const route = dmReplyRoutes.get(dm.author.id);
  if (!route) {
    return dm.reply('⚙️ Apologies—I have no active staff conversation on file for your account.').catch(() => {});
  }
  try {
    await route.admin.send('💬 **DM Reply from ' + dm.author.tag + '** *(via ' + route.guildName + ')*:\n' + dm.content);
    await dm.react('✅');
  } catch {
    await dm.reply('❌ Unable to forward your reply (the staff member has DMs closed).').catch(() => {});
  }
});
// --- INTERACTIVE TICKETS & AUTO-WELCOME ---
client.on('guildMemberAdd', async (member) => {
    if (!member.user.bot) {
    const autoRoleId = autoRoles.get(member.guild.id);
    if (autoRoleId) {
      const role = member.guild.roles.cache.get(autoRoleId);
      if (role && role.editable) await member.roles.add(role).catch(console.error);
    }
  }
  const cfg = welcomeConfigs.get(member.guild.id);
  if (!cfg) return;
  const ch = member.guild.channels.cache.get(cfg.channelId);
  if (!ch) return;
  const embed = new EmbedBuilder()
    .setTitle(cfg.title.replace('{user}', member.user.username).replace('{server}', member.guild.name))
    .setDescription(cfg.description.replace('{user}', '<@' + member.id + '>').replace('{server}', member.guild.name))
    .setColor(cfg.color)
    .setThumbnail(member.user.displayAvatarURL())
    .setTimestamp();
  if (cfg.imageUrl) embed.setImage(cfg.imageUrl);
  ch.send({ content: 'Welcome <@' + member.id + '>!', embeds: [embed] }).catch(console.error);
});

client.on('interactionCreate', async (interaction) => {
  try {
        if (interaction.isButton() && interaction.customId.startsWith('open_ticket_')) {
      const panelId = interaction.customId.replace('open_', '');
      let cfg = ticketConfigs.get(panelId);
      if (!cfg) {
        cfg = { categoryName: 'verification ticket', questions: ['What is your username and reason for joining?'], counter: 0 };
        ticketConfigs.set(panelId, cfg);
        saveData();
      }

      const modal = new ModalBuilder().setCustomId('submit_' + panelId).setTitle('Ticket Form');
      cfg.questions.forEach((q, idx) => {
        const input = new TextInputBuilder()
          .setCustomId('q_' + idx)
          .setLabel(q.slice(0, 45))
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
      });
      return await interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('submit_ticket_')) {
      const panelId = interaction.customId.replace('submit_', '');
      let cfg = ticketConfigs.get(panelId);
      if (!cfg) {
        cfg = { categoryName: 'verification ticket', questions: ['What is your username and reason for joining?'], counter: 0 };
        ticketConfigs.set(panelId, cfg);
      }

      await interaction.deferReply({ ephemeral: true });
      cfg.counter += 1;
      saveData();
      const guild = interaction.guild;

      let category = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes(cfg.categoryName.toLowerCase()));
      if (!category) {
        category = await guild.channels.create({ name: cfg.categoryName, type: ChannelType.GuildCategory });
      }

            const overwrites = [
        { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
        { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
      ];
      if (cfg.publicToEveryone) {
        overwrites.push({ id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
      } else {
        overwrites.push({ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] });
        for (const rId of cfg.allowedRoleIds || []) {
          if (guild.roles.cache.has(rId)) {
            overwrites.push({ id: rId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
          }
        }
      }

      const ticketCh = await guild.channels.create({
        name: 'ticket-' + cfg.counter,
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: overwrites,
      });

      const answersEmbed = new EmbedBuilder()
        .setTitle('🎫 Ticket #' + cfg.counter + ' — ' + interaction.user.tag)
        .setColor('#57F287')
        .setDescription(cfg.questions.map((q, i) => '**' + (i + 1) + '. ' + q + '**\n' + interaction.fields.getTextInputValue('q_' + i)).join('\n\n'))
        .setTimestamp();

      const closeRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('close_ticket_channel').setLabel('🔒 Close Ticket').setStyle(ButtonStyle.Danger)
      );

      const rolePings = (cfg.pingRoleIds || []).map((id) => '<@&' + id + '>').join(' ');
      await ticketCh.send({
        content: '<@' + interaction.user.id + '> ' + rolePings + ' Welcome! Staff will review your answers shortly.',
        embeds: [answersEmbed],
        components: [closeRow],
      });
      return await interaction.editReply('✅ Your ticket has been created: <#' + ticketCh.id + '>');
    }

    if (interaction.isButton() && interaction.customId === 'close_ticket_channel') {
      await interaction.reply('🔒 Closing ticket in 5 seconds...');
      setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
    }
  } catch (err) {
    console.error('Ticket interaction error:', err);
  }
});

client.once('ready', () => console.log('Jarvis online as ' + client.user.tag + '!'));
client.login(process.env.DISCORD_TOKEN);
