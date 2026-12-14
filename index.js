require('dotenv').config();
const express = require('express');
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
  ],
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function resolveMember(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<@!>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) {
    try {
      return await guild.members.fetch(cleanId);
    } catch {
      return null;
    }
  }
  const query = cleanId.toLowerCase();
  const members = await guild.members.fetch();
  return (
    members.find(
      (m) =>
        m.user.username.toLowerCase() === query ||
        m.displayName.toLowerCase() === query ||
        m.user.username.toLowerCase().includes(query) ||
        m.displayName.toLowerCase().includes(query)
    ) || null
  );
}

function resolveRole(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<@&>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) return guild.roles.cache.get(cleanId) || null;
  const query = cleanId.toLowerCase();
  return (
    guild.roles.cache.find((r) => r.name.toLowerCase() === query) ||
    guild.roles.cache.find((r) => r.name.toLowerCase().includes(query)) ||
    null
  );
}

function resolveChannel(guild, identifier) {
  if (!identifier) return null;
  const cleanId = identifier.replace(/[<#>]/g, '').trim();
  if (/^\d{17,20}$/.test(cleanId)) return guild.channels.cache.get(cleanId) || null;
  const query = cleanId.toLowerCase();
  return (
    guild.channels.cache.find((c) => c.name.toLowerCase() === query) ||
    guild.channels.cache.find((c) => c.name.toLowerCase().includes(query)) ||
    null
  );
}
const toolDeclarations = [
  {
    name: 'create_channels',
    description: 'Create text, voice, or category channels',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: 'Channel or category name' },
        count: { type: Type.INTEGER, description: 'Number of channels (default 1)' },
        channelType: { type: Type.STRING, description: '"text", "voice", or "category"' },
      },
      required: ['prefix', 'count'],
    },
  },
  {
    name: 'delete_channels',
    description: 'Delete channels whose names start with a prefix',
    parameters: {
      type: Type.OBJECT,
      properties: { prefix: { type: Type.STRING, description: 'Prefix of channels to delete' } },
      required: ['prefix'],
    },
  },
  {
    name: 'rename_channel',
    description: 'Rename an existing channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        channel: { type: Type.STRING, description: 'Channel name, #mention, or "current"' },
        newName: { type: Type.STRING, description: 'New channel name' },
      },
      required: ['channel', 'newName'],
    },
  },
  {
    name: 'move_channel',
    description: 'Move a channel into a category',
    parameters: {
      type: Type.OBJECT,
      properties: {
        channel: { type: Type.STRING, description: 'Channel name, #mention, or "current"' },
        category: { type: Type.STRING, description: 'Target category name' },
      },
      required: ['channel', 'category'],
    },
  },
  {
    name: 'set_channel_topic',
    description: 'Set or update the topic of a text channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        channel: { type: Type.STRING, description: 'Channel name, #mention, or "current"' },
        topic: { type: Type.STRING, description: 'New channel topic text' },
      },
      required: ['channel', 'topic'],
    },
  },
  {
    name: 'clone_channel',
    description: 'Clone an existing channel with its permissions',
    parameters: {
      type: Type.OBJECT,
      properties: {
        channel: { type: Type.STRING, description: 'Channel name, #mention, or "current"' },
        newName: { type: Type.STRING, description: 'Optional name for the cloned channel' },
      },
      required: ['channel'],
    },
  },
  {
    name: 'lock_channel',
    description: 'Lock or unlock the current channel',
    parameters: {
      type: Type.OBJECT,
      properties: { locked: { type: Type.BOOLEAN, description: 'true to lock, false to unlock' } },
      required: ['locked'],
    },
  },
  {
    name: 'set_slowmode',
    description: 'Set slowmode delay in seconds on the current channel',
    parameters: {
      type: Type.OBJECT,
      properties: { seconds: { type: Type.INTEGER, description: 'Slowmode in seconds (0 to disable)' } },
      required: ['seconds'],
    },
  },
  {
    name: 'purge_messages',
    description: 'Bulk delete recent messages in the current channel (1 to 100)',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: { type: Type.INTEGER, description: 'Number of messages (1-100)' },
        targetUser: { type: Type.STRING, description: 'Optional user to filter messages' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'warn_member',
    description: 'Issue a formal warning to a member and log the infraction',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        reason: { type: Type.STRING, description: 'Reason for the warning' },
      },
      required: ['user', 'reason'],
    },
  },
  {
    name: 'move_member',
    description: 'Move a member currently in voice to another voice channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        voiceChannel: { type: Type.STRING, description: 'Target voice channel name' },
      },
      required: ['user', 'voiceChannel'],
    },
  },
  {
    name: 'kick_member',
    description: 'Kick a member from the server',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        reason: { type: Type.STRING, description: 'Reason for kicking' },
      },
      required: ['user'],
    },
  },
  {
    name: 'ban_member',
    description: 'Ban a single member from the server',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        reason: { type: Type.STRING, description: 'Reason for banning' },
      },
      required: ['user'],
    },
  },
  {
    name: 'mass_ban',
    description: 'Ban multiple users at once during a spam raid',
    parameters: {
      type: Type.OBJECT,
      properties: {
        users: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'List of usernames, @mentions, or User IDs' },
        reason: { type: Type.STRING, description: 'Reason for mass ban' },
      },
      required: ['users'],
    },
  },
  {
    name: 'unban_user',
    description: 'Unban a user by username or numeric User ID',
    parameters: {
      type: Type.OBJECT,
      properties: { user: { type: Type.STRING, description: 'Username or numeric User ID' } },
      required: ['user'],
    },
  },
  {
    name: 'timeout_member',
    description: 'Timeout (mute) or unmute a member in minutes',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        minutes: { type: Type.INTEGER, description: 'Duration in minutes (0 to unmute)' },
        reason: { type: Type.STRING, description: 'Reason for timeout' },
      },
      required: ['user', 'minutes'],
    },
  },
  {
    name: 'set_nickname',
    description: 'Change or reset a server member nickname',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        nickname: { type: Type.STRING, description: 'New nickname or "reset"' },
      },
      required: ['user', 'nickname'],
    },
  },
  {
    name: 'create_role',
    description: 'Create a new server role',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Role name' },
        color: { type: Type.STRING, description: 'Color name or hex code' },
      },
      required: ['name'],
    },
  },
  {
    name: 'delete_role',
    description: 'Delete a role from the server',
    parameters: {
      type: Type.OBJECT,
      properties: { role: { type: Type.STRING, description: 'Role name, @mention, or ID' } },
      required: ['role'],
    },
  },
  {
    name: 'manage_member_role',
    description: 'Add or remove a role on a single server member',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        role: { type: Type.STRING, description: 'Role name, @mention, or ID' },
        action: { type: Type.STRING, description: '"add" or "remove"' },
      },
      required: ['user', 'role', 'action'],
    },
  },
  {
    name: 'list_members_with_role',
    description: 'List all members who currently hold a specific role',
    parameters: {
      type: Type.OBJECT,
      properties: { role: { type: Type.STRING, description: 'Role name, @mention, or ID' } },
      required: ['role'],
    },
  },
  {
    name: 'mass_assign_role',
    description: 'Assign a role to multiple specified users or to all human members',
    parameters: {
      type: Type.OBJECT,
      properties: {
        role: { type: Type.STRING, description: 'Role name, @mention, or ID' },
        users: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'List of usernames/mentions, or ["all"] for all human members' },
      },
      required: ['role', 'users'],
    },
  },
  {
    name: 'edit_role_permissions',
    description: 'Allow or deny a role permission in the current channel (view, send, connect)',
    parameters: {
      type: Type.OBJECT,
      properties: {
        role: { type: Type.STRING, description: 'Role name, @mention, or ID' },
        permission: { type: Type.STRING, description: '"view", "send", or "connect"' },
        allow: { type: Type.BOOLEAN, description: 'true to allow, false to deny' },
      },
      required: ['role', 'permission', 'allow'],
    },
  },
  {
    name: 'server_audit_log',
    description: 'Fetch recent administrative audit log actions from the server',
    parameters: {
      type: Type.OBJECT,
      properties: { limit: { type: Type.INTEGER, description: 'Number of entries (1-15, default 5)' } },
      required: [],
    },
  },
  {
    name: 'poll_create',
    description: 'Create a reaction poll with options in the current channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: { type: Type.STRING, description: 'The poll question' },
        options: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2 to 9 poll choices' },
      },
      required: ['question', 'options'],
    },
  },
   {
    name: 'send_dm',
    description: 'Send a direct message (DM) to a specific server member',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username, @mention, or User ID' },
        message: { type: Type.STRING, description: 'The DM text to send' },
      },
      required: ['user', 'message'],
    },
  },

  {
    name: 'schedule_announcement',
    description: 'Schedule an announcement message to post after a delay in minutes',
    parameters: {
      type: Type.OBJECT,
      properties: {
        delayMinutes: { type: Type.INTEGER, description: 'Minutes from now to post (1 to 1440)' },
        announcement: { type: Type.STRING, description: 'The announcement message text' },
        channel: { type: Type.STRING, description: 'Target channel name, #mention, or "current"' },
      },
      required: ['delayMinutes', 'announcement'],
    },
  },
];

const DANGEROUS_TOOLS = new Set([
  'delete_channels',
  'delete_role',
  'kick_member',
  'ban_member',
  'mass_ban',
  'purge_messages',
  'mass_assign_role',
]);

const memberWarnings = new Map();

async function buildPreview(guild, functionCalls) {
  const lines = [];
  for (const call of functionCalls) {
    const args = call.args;
    if (call.name === 'delete_channels') {
      const prefix = args.prefix.toLowerCase();
      const matches = guild.channels.cache.filter((c) => c.name.toLowerCase().startsWith(prefix));
      const names = matches.size > 0 ? matches.map((c) => '#' + c.name).join(', ') : 'None found';
      lines.push('• **Delete Channels** starting with "' + args.prefix + '": ' + names);
    } else if (call.name === 'delete_role') {
      const role = resolveRole(guild, args.role);
      lines.push('• **Delete Role**: ' + (role ? '@' + role.name : '"' + args.role + '" (not found)'));
    } else if (call.name === 'kick_member') {
      const member = await resolveMember(guild, args.user);
      lines.push('• **Kick Member**: ' + (member ? member.user.tag : args.user));
    } else if (call.name === 'ban_member') {
      const member = await resolveMember(guild, args.user);
      lines.push('• **Ban Member**: ' + (member ? member.user.tag : args.user));
    } else if (call.name === 'mass_ban') {
      lines.push('• **Mass Ban**: ' + args.users.join(', '));
    } else if (call.name === 'purge_messages') {
      lines.push('• **Purge Messages**: Up to ' + args.amount + ' message(s)');
    } else if (call.name === 'mass_assign_role') {
      lines.push('• **Mass Assign Role** "' + args.role + '" to: ' + args.users.join(', '));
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
      const count = Math.min(Math.max(args.count || 1, 1), 20);
      const t = args.channelType?.toLowerCase();
      const chType = t === 'voice' ? ChannelType.GuildVoice : t === 'category' ? ChannelType.GuildCategory : ChannelType.GuildText;
      const category = t === 'category' ? null : message.channel.parent;
      for (let i = 1; i <= count; i++) {
        const name = count === 1 ? args.prefix : args.prefix + '-' + i;
        const ch = await message.guild.channels.create({
          name,
          type: chType,
          parent: category ? category.id : null,
        });
        results.push('✅ Created ' + (t === 'voice' ? '🔊' : t === 'category' ? '📁' : '#') + ch.name);
      }
    }

    if (call.name === 'delete_channels') {
      const prefix = args.prefix.toLowerCase();
      const channels = message.guild.channels.cache.filter((c) => c.name.toLowerCase().startsWith(prefix));
      if (channels.size === 0) results.push('❌ No channels found starting with "' + args.prefix + '"');
      else {
        for (const [, ch] of channels) {
          const name = ch.name;
          await ch.delete();
          results.push('✅ Deleted #' + name);
        }
      }
    }

    if (call.name === 'rename_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch) results.push('❌ Could not find channel "' + args.channel + '".');
      else {
        const oldName = ch.name;
        await ch.setName(args.newName);
        results.push('✏️ Renamed #' + oldName + ' to **#' + ch.name + '**');
      }
    }

    if (call.name === 'move_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      const cat = message.guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes(args.category.toLowerCase()));
      if (!ch) results.push('❌ Could not find channel "' + args.channel + '".');
      else if (!cat) results.push('❌ Could not find category "' + args.category + '".');
      else {
        await ch.setParent(cat.id);
        results.push('📂 Moved **#' + ch.name + '** into **' + cat.name + '**');
      }
    }

    if (call.name === 'set_channel_topic') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch || !ch.setTopic) results.push('❌ Could not find text channel "' + args.channel + '".');
      else {
        await ch.setTopic(args.topic);
        results.push('📌 Updated topic for <#' + ch.id + '>');
      }
    }

    if (call.name === 'clone_channel') {
      const ch = args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel);
      if (!ch) results.push('❌ Could not find channel "' + args.channel + '".');
      else {
        const cloned = await ch.clone({ name: args.newName || ch.name + '-copy' });
        results.push('📋 Cloned channel as **#' + cloned.name + '**');
      }
    }

    if (call.name === 'lock_channel') {
      await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
        SendMessages: args.locked ? false : null,
      });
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
        if (!target) {
          results.push('❌ Could not locate user "' + args.targetUser + '", sir.');
          continue;
        }
        toDelete = toDelete.filter((m) => m.author.id === target.id);
      }
      const batch = Array.from(toDelete.values()).slice(0, amount);
      const deleted = await message.channel.bulkDelete(batch, true);
      results.push('🧹 Purged **' + deleted.size + '** message(s).');
    }

    if (call.name === 'warn_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else {
        const key = message.guild.id + ':' + member.id;
        const list = memberWarnings.get(key) || [];
        list.push({ reason: args.reason, date: new Date().toLocaleDateString() });
        memberWarnings.set(key, list);
        try {
          await member.send('⚠️ You have received a formal warning in **' + message.guild.name + '**: ' + args.reason + ' (Total warnings: ' + list.length + ')');
        } catch {}
        results.push('⚠️ Warned **' + member.user.tag + '** (Total infractions: **' + list.length + '**) — *' + args.reason + '*');
      }
    }

    if (call.name === 'move_member') {
      const member = await resolveMember(message.guild, args.user);
      const vc = message.guild.channels.cache.find((c) => c.type === ChannelType.GuildVoice && c.name.toLowerCase().includes(args.voiceChannel.toLowerCase()));
      if (!member) results.push('❌ Could not locate member "' + args.user + '".');
      else if (!member.voice.channel) results.push('❌ **' + member.user.tag + '** is not connected to a voice channel.');
      else if (!vc) results.push('❌ Could not find voice channel "' + args.voiceChannel + '".');
      else {
        await member.voice.setChannel(vc);
        results.push('🔊 Moved **' + member.user.tag + '** to **' + vc.name + '**');
      }
    }
    if (call.name === 'kick_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else if (!member.kickable) results.push('❌ Unable to kick **' + member.user.tag + '** (role too high).');
      else {
        await member.kick(args.reason || 'Removed via Jarvis');
        results.push('👢 Kicked **' + member.user.tag + '**');
      }
    }

    if (call.name === 'ban_member') {
      const member = await resolveMember(message.guild, args.user);
      if (member) {
        if (!member.bannable) results.push('❌ Unable to ban **' + member.user.tag + '** (role too high).');
        else {
          await member.ban({ reason: args.reason || 'Banned via Jarvis' });
          results.push('🔨 Banned **' + member.user.tag + '**');
        }
      } else if (/^\d{17,20}$/.test(args.user.trim())) {
        await message.guild.members.ban(args.user.trim());
        results.push('🔨 Banned User ID (' + args.user.trim() + ')');
      } else results.push('❌ Could not locate member "' + args.user + '", sir.');
    }

    if (call.name === 'mass_ban') {
      let bannedCount = 0;
      for (const u of args.users) {
        const member = await resolveMember(message.guild, u);
        if (member && member.bannable) {
          await member.ban({ reason: args.reason || 'Mass ban via Jarvis' });
          bannedCount++;
        } else if (/^\d{17,20}$/.test(u.trim())) {
          await message.guild.members.ban(u.trim(), { reason: args.reason || 'Mass ban via Jarvis' });
          bannedCount++;
        }
      }
      results.push('🔨 Mass-banned **' + bannedCount + '** account(s).');
    }

    if (call.name === 'unban_user') {
      const bans = await message.guild.bans.fetch();
      const query = args.user.replace(/[<@!>]/g, '').trim().toLowerCase();
      const match = bans.find((b) => b.user.id === query || b.user.username.toLowerCase().includes(query));
      if (match) {
        await message.guild.members.unban(match.user.id);
        results.push('✅ Unbanned **' + match.user.tag + '**');
      } else results.push('❌ No banned user matched "' + args.user + '".');
    }

    if (call.name === 'timeout_member') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else if (!member.moderatable) results.push('❌ Unable to timeout **' + member.user.tag + '** (role too high).');
      else if (args.minutes <= 0) {
        await member.timeout(null);
        results.push('🔊 Lifted timeout for **' + member.user.tag + '**');
      } else {
        await member.timeout(Math.min(args.minutes, 40320) * 60 * 1000, args.reason || 'Timed out via Jarvis');
        results.push('⏳ Timed out **' + member.user.tag + '** for **' + args.minutes + 'm**');
      }
    }

    if (call.name === 'set_nickname') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else if (!member.manageable) results.push('❌ Unable to modify nickname for **' + member.user.tag + '** (role too high).');
      else {
        const newNick = !args.nickname || args.nickname.toLowerCase() === 'reset' ? null : args.nickname;
        await member.setNickname(newNick);
        results.push(newNick ? '🏷️ Updated nickname to **' + newNick + '**' : '🏷️ Reset nickname');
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
      const cleanColor = args.color ? args.color.toLowerCase().replace(/[\s_-]/g, '') : '';
      const role = await message.guild.roles.create({
        name: args.name,
        color: cleanColor ? colors[cleanColor] || args.color : undefined,
      });
      results.push('🎭 Created role **@' + role.name + '**');
    }

    if (call.name === 'delete_role') {
      const role = resolveRole(message.guild, args.role);
      if (!role) results.push('❌ Could not locate role "' + args.role + '", sir.');
      else if (!role.editable) results.push('❌ Unable to delete **@' + role.name + '** (role too high).');
      else {
        const name = role.name;
        await role.delete();
        results.push('🗑️ Deleted role **@' + name + '**');
      }
    }

    if (call.name === 'manage_member_role') {
      const member = await resolveMember(message.guild, args.user);
      const role = resolveRole(message.guild, args.role);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else if (!role) results.push('❌ Could not locate role "' + args.role + '", sir.');
      else if (!role.editable) results.push('❌ Unable to assign **@' + role.name + '** (move bot role higher).');
      else if (args.action === 'remove') {
        await member.roles.remove(role);
        results.push('➖ Removed **@' + role.name + '** from **' + member.user.tag + '**');
      } else {
        await member.roles.add(role);
        results.push('➕ Assigned **@' + role.name + '** to **' + member.user.tag + '**');
      }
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
      if (!role || !role.editable) results.push('❌ Cannot assign role "' + args.role + '" (not found or role too high).');
      else {
        const members = await message.guild.members.fetch();
        let count = 0;
        if (args.users.length === 1 && args.users[0].toLowerCase() === 'all') {
          for (const [, m] of members) {
            if (!m.user.bot && !m.roles.cache.has(role.id)) {
              await m.roles.add(role);
              count++;
            }
          }
        } else {
          for (const u of args.users) {
            const m = await resolveMember(message.guild, u);
            if (m && !m.roles.cache.has(role.id)) {
              await m.roles.add(role);
              count++;
            }
          }
        }
        results.push('🎭 Assigned **@' + role.name + '** to **' + count + '** member(s).');
      }
    }

    if (call.name === 'edit_role_permissions') {
      const role = resolveRole(message.guild, args.role);
      if (!role) results.push('❌ Could not locate role "' + args.role + '".');
      else {
        const p = args.permission.toLowerCase();
        const permObj = p.includes('view') ? { ViewChannel: args.allow } : p.includes('connect') ? { Connect: args.allow } : { SendMessages: args.allow };
        await message.channel.permissionOverwrites.edit(role, permObj);
        results.push('🔐 Updated **@' + role.name + '** permissions in <#' + message.channel.id + '>');
      }
    }

    if (call.name === 'server_audit_log') {
      const limit = Math.min(Math.max(args.limit || 5, 1), 15);
      const logs = await message.guild.fetchAuditLogs({ limit });
      const entries = logs.entries.map((e) => '• **' + e.executor?.tag + '** → `' + AuditLogEvent[e.action] + '`');
      results.push('📋 **Recent Audit Log:**\n' + (entries.join('\n') || 'No recent entries.'));
    }

    if (call.name === 'poll_create') {
      const emojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
      const opts = args.options.slice(0, 9);
      const body = opts.map((o, i) => emojis[i] + ' ' + o).join('\n');
      const pollMsg = await message.channel.send('📊 **' + args.question + '**\n\n' + body);
      for (let i = 0; i < opts.length; i++) await pollMsg.react(emojis[i]);
      results.push('📊 Poll initiated in <#' + message.channel.id + '>');
    }
    if (call.name === 'send_dm') {
      const member = await resolveMember(message.guild, args.user);
      if (!member) results.push('❌ Could not locate member "' + args.user + '", sir.');
      else if (member.user.bot) results.push('❌ Cannot send DMs to another bot, sir.');
      else {
        try {
          await member.send('📨 **Message from ' + message.guild.name + ' Staff:**\n' + args.message);
          results.push('📨 Sent DM to **' + member.user.tag + '**');
        } catch {
          results.push('❌ Could not DM **' + member.user.tag + '** (they have DMs disabled).');
        }
      }
    }

    if (call.name === 'schedule_announcement') {
      const mins = Math.min(Math.max(args.delayMinutes, 1), 1440);
      const targetCh = !args.channel || args.channel === 'current' ? message.channel : resolveChannel(message.guild, args.channel) || message.channel;
      setTimeout(() => {
        targetCh.send('📢 **Announcement:**\n' + args.announcement).catch(console.error);
      }, mins * 60 * 1000);
      results.push('⏰ Scheduled announcement in <#' + targetCh.id + '> for **' + mins + ' minute(s)** from now.');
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
    else if (call.name === 'manage_member_role') {
      reverse.push({ name: 'manage_member_role', args: { user: args.user, role: args.role, action: args.action === 'remove' ? 'add' : 'remove' } });
    }
  }
  return reverse;
}

client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild || !message.content.startsWith('!ai ')) return;
  const isAdmin = message.member.permissions.has(PermissionFlagsBits.Administrator);
  const prompt = message.content.slice(4).trim();
  if (!prompt) return;

  // Strict 3-second cooldown for EVERYONE (Admins + Members)
  const now = Date.now();
  const lastUsed = memberCooldowns.get(message.author.id) || 0;
  if (now - lastUsed < 3000) {
    const wait = ((3000 - (now - lastUsed)) / 1000).toFixed(1);
    return message.reply('⏳ Please wait **' + wait + 's** before using `!ai` again, sir.');
  }
  memberCooldowns.set(message.author.id, now);

  // Built-in !ai help command
  if (prompt.toLowerCase() === 'help' || prompt.toLowerCase() === 'commands') {
    const memberHelp =
      '⚙️ **Jarvis Command Directory**\n' +
      '• **General AI Chat:** `!ai <any question>` *(remembers recent chat)*\n' +
      '• **Rock, Paper, Scissors:** `!ai play rps`\n' +
      '• **Number Guess (1–5):** `!ai play guess`';
    const adminHelp =
      '\n\n🛡️ **Administrator Protocols:**\n' +
      '• **Channels:** create, delete ⚠️, rename, move, clone, lock/unlock, slowmode, set topic\n' +
      '• **Moderation:** warn, timeout, kick ⚠️, ban ⚠️, mass ban ⚠️, unban, move voice, nickname\n' +
      '• **Roles:** create (25+ colors), delete ⚠️, add/remove, mass assign ⚠️, list members, edit permissions\n' +
      '• **Utilities:** purge ⚠️, send DM, create poll, schedule announcement, audit log, `undo`';
    return message.reply(isAdmin ? memberHelp + adminHelp : memberHelp);
  }

  }
  // --- MINI-GAMES FOR ALL MEMBERS ---
  const gameCmd = prompt.toLowerCase();
  if (gameCmd === 'play rps' || gameCmd === 'rps' || gameCmd === 'rock paper scissors') {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rps_rock').setLabel('🪨 Rock').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('rps_paper').setLabel('📄 Paper').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('rps_scissors').setLabel('✂️ Scissors').setStyle(ButtonStyle.Primary)
    );
    const gMsg = await message.reply({ content: '🎮 **Rock, Paper, Scissors!** Choose your move, ' + message.author.username + ':', components: [row] });
    try {
      const inter = await gMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 20000 });
      const userPick = inter.customId.replace('rps_', '');
      const choices = ['rock', 'paper', 'scissors'];
      const botPick = choices[Math.floor(Math.random() * 3)];
      const win = (userPick === 'rock' && botPick === 'scissors') || (userPick === 'paper' && botPick === 'rock') || (userPick === 'scissors' && botPick === 'paper');
      const outcome = userPick === botPick ? "🤝 **It's a tie!**" : win ? '🎉 **You win!**' : '⚙️ **Jarvis wins!**';
      return await inter.update({ content: '🎮 You chose **' + userPick + '** | Jarvis chose **' + botPick + '**\n' + outcome, components: [] });
    } catch {
      return await gMsg.edit({ content: '⏱️ Game timed out.', components: [] });
    }
  }

  if (gameCmd === 'play guess' || gameCmd === 'guess' || gameCmd === 'number game') {
    const secret = Math.floor(Math.random() * 5) + 1;
    const row = new ActionRowBuilder().addComponents(
      [1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId('num_' + n).setLabel(String(n)).setStyle(ButtonStyle.Secondary))
    );
    const gMsg = await message.reply({ content: '🎲 **Guess the Number (1–5)!** Pick a button:', components: [row] });
    try {
      const inter = await gMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 20000 });
      const pick = Number(inter.customId.replace('num_', ''));
      const res = pick === secret ? '🎉 **Spot on!** The number was **' + secret + '**.' : '❌ **Not quite!** You picked **' + pick + '**, but Jarvis chose **' + secret + '**.';
      return await inter.update({ content: '🎲 ' + res, components: [] });
    } catch {
      return await gMsg.edit({ content: '⏱️ Game timed out.', components: [] });
    }
  }


  const replyMsg = await message.reply(isAdmin ? '⚙️ Processing request, sir...' : '⚙️ One moment...');

  try {
    const lowerPrompt = prompt.toLowerCase();
    if (isAdmin && (lowerPrompt === 'undo' || lowerPrompt === 'revert' || lowerPrompt === 'undo that' || lowerPrompt === 'revert that')) {
      const history = actionHistory.get(message.guild.id) || [];
      const lastAction = history.pop();
      if (!lastAction || lastAction.reverseCalls.length === 0) {
        return await replyMsg.edit('⚙️ Apologies, sir—I have no recent reversible actions stored in memory.');
      }
      const needsConfirm = lastAction.reverseCalls.some((c) => DANGEROUS_TOOLS.has(c.name));
      if (needsConfirm) {
        const preview = await buildPreview(message.guild, lastAction.reverseCalls);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('confirm_undo').setLabel('Confirm Undo').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cancel_undo').setLabel('Cancel').setStyle(ButtonStyle.Danger)
        );
        await replyMsg.edit({ content: '⚠️ **Confirm Reversal, sir.** Reverting *"' + lastAction.summary + '"* will execute:\n' + preview, components: [row] });
        try {
          const inter = await replyMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 30000 });
          if (inter.customId === 'cancel_undo') {
            history.push(lastAction);
            return await inter.update({ content: '🛑 **Reversal aborted, sir.**', components: [] });
          }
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
    const contents = [...pastMessages, { role: 'user', parts: [{ text: prompt }] }];
    const config = isAdmin
      ? {
          systemInstruction:
            'You are Jarvis, an intelligent, composed, and slightly witty British AI butler managing a Discord server. Address the user politely (e.g., "sir"), keep answers concise, remember recent conversation context, and execute your available tools whenever asked to manage channels, roles, messages, or members.',
          tools: [{ functionDeclarations: toolDeclarations }],
        }
      : {
          systemInstruction:
            'You are Jarvis, a polite and witty British AI assistant in a Discord server. Answer general questions, trivia, or gaming tips concisely (under 1500 characters) while remembering recent conversation context. You do NOT have server moderation or channel tools for regular members—if asked to modify the server, kick/ban, or manage roles, politely explain that only Administrators have clearance for those protocols.',
        };

    const response = await ai.models.generateContent({ model: 'gemini-3.5-flash-lite', contents, config });

    if (isAdmin && response.functionCalls && response.functionCalls.length > 0) {
      const needsConfirmation = response.functionCalls.some((c) => DANGEROUS_TOOLS.has(c.name));
      const reverseCalls = buildReverseCalls(response.functionCalls);

      if (needsConfirmation) {
        const preview = await buildPreview(message.guild, response.functionCalls);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('confirm_action').setLabel('Confirm').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cancel_action').setLabel('Cancel').setStyle(ButtonStyle.Danger)
        );
        await replyMsg.edit({ content: '⚠️ **Confirmation Required, sir.** I am prepared to execute:\n' + preview + '\n\n*Please confirm within 30 seconds.*', components: [row] });
        try {
          const interaction = await replyMsg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (i) => i.user.id === message.author.id, time: 30000 });
          if (interaction.customId === 'cancel_action') return await interaction.update({ content: '🛑 **Action aborted, sir.** Nothing was changed.', components: [] });
          await interaction.update({ content: '⚙️ **Executing confirmed protocols, sir...**', components: [] });
          const results = await executeTools(message, replyMsg, response.functionCalls);
          const finalReply = '⚙️ **Right away, sir.**\n' + results.join('\n');
          if (reverseCalls.length > 0) logReversibleAction(message.guild.id, prompt, reverseCalls);
          saveChannelHistory(message.channel.id, 'user', prompt);
          saveChannelHistory(message.channel.id, 'model', finalReply);
          await replyMsg.edit({ content: finalReply, components: [] });
        } catch {
          await replyMsg.edit({ content: '⏱️ **Confirmation timed out, sir.** Action cancelled for safety.', components: [] });
        }
      } else {
        const results = await executeTools(message, replyMsg, response.functionCalls);
        const finalReply = '⚙️ **Right away, sir.**\n' + results.join('\n');
        if (reverseCalls.length > 0) logReversibleAction(message.guild.id, prompt, reverseCalls);
        saveChannelHistory(message.channel.id, 'user', prompt);
        saveChannelHistory(message.channel.id, 'model', finalReply);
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
    await replyMsg.edit('❌ Apologies—I encountered a system fault: "' + err.message + '"');
  }
});
// --- ANTI-SPAM & ANTI-NUKE SECURITY ---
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
      if (msg.member?.moderatable) await msg.member.timeout(60 * 1000, 'Jarvis Auto-Mod: Spam detected');
      const warn = await msg.channel.send('🛡️ **Anti-Spam:** Purged spam from **' + msg.author.tag + '** and applied a 1m timeout.');
      setTimeout(() => warn.delete().catch(() => {}), 6000);
    } catch (e) {
      console.error('Anti-spam error:', e);
    }
  }
});

async function handleNukeCheck(guild, auditType, label) {
  try {
    const logs = await guild.fetchAuditLogs({ limit: 1, type: auditType });
    const entry = logs.entries.first();
    if (!entry || Date.now() - entry.createdTimestamp > 5000) return;
    const executor = entry.executor;
    if (!executor || executor.id === client.user.id || executor.id === guild.ownerId) return;

    const key = guild.id + ':' + executor.id;
    const now = Date.now();
    const actions = (nukeTracker.get(key) || []).filter((t) => now - t < 10000);
    actions.push(now);
    nukeTracker.set(key, actions);

    if (actions.length >= 3) {
      nukeTracker.delete(key);
      const member = await guild.members.fetch(executor.id).catch(() => null);
      if (member && member.manageable) {
        await member.roles.set([], 'Jarvis Anti-Nuke: Rapid ' + label + ' deletion');
      }
      const alertCh = guild.systemChannel || guild.channels.cache.find((c) => c.isTextBased() && c.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages));
      if (alertCh) {
        await alertCh.send('🚨 **ANTI-NUKE TRIGGERED!** Stripped all roles from **' + executor.tag + '** for rapid ' + label + ' deletion.');
      }
    }
  } catch (e) {
    console.error('Anti-nuke error:', e);
  }
}

client.on('channelDelete', (ch) => { if (ch.guild) handleNukeCheck(ch.guild, AuditLogEvent.ChannelDelete, 'channel'); });
client.on('roleDelete', (role) => { if (role.guild) handleNukeCheck(role.guild, AuditLogEvent.RoleDelete, 'role'); });

client.once('ready', () => console.log('Jarvis online as ' + client.user.tag + '!'));
client.login(process.env.DISCORD_TOKEN);
