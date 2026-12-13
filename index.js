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
  if (/^\d{17,20}$/.test(cleanId)) {
    return guild.roles.cache.get(cleanId) || null;
  }
  const query = cleanId.toLowerCase();
  return (
    guild.roles.cache.find((r) => r.name.toLowerCase() === query) ||
    guild.roles.cache.find((r) => r.name.toLowerCase().includes(query)) ||
    null
  );
}

const toolDeclarations = [
  {
    name: 'create_channels',
    description: 'Create one or more text or voice channels in the current category',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: 'Channel name or prefix' },
        count: { type: Type.INTEGER, description: 'Number of channels (default 1)' },
        channelType: { type: Type.STRING, description: '"text" or "voice"' },
      },
      required: ['prefix', 'count'],
    },
  },
  {
    name: 'delete_channels',
    description: 'Delete channels whose names start with a prefix',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: 'Prefix of channels to delete' },
      },
      required: ['prefix'],
    },
  },
  {
    name: 'lock_channel',
    description: 'Lock or unlock the current channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        locked: { type: Type.BOOLEAN, description: 'true to lock, false to unlock' },
      },
      required: ['locked'],
    },
  },
  {
    name: 'set_slowmode',
    description: 'Set slowmode delay in seconds on the current channel',
    parameters: {
      type: Type.OBJECT,
      properties: {
        seconds: { type: Type.INTEGER, description: 'Slowmode in seconds (0 to disable)' },
      },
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
    description: 'Ban a member from the server',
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
    name: 'unban_user',
    description: 'Unban a user by username or numeric User ID',
    parameters: {
      type: Type.OBJECT,
      properties: {
        user: { type: Type.STRING, description: 'Username or numeric User ID' },
      },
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
      properties: {
        role: { type: Type.STRING, description: 'Role name, @mention, or ID' },
      },
      required: ['role'],
    },
  },
  {
    name: 'manage_member_role',
    description: 'Add or remove a role on a server member',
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
];
const DANGEROUS_TOOLS = new Set([
  'delete_channels',
  'delete_role',
  'kick_member',
  'ban_member',
  'purge_messages',
]);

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
    } else if (call.name === 'purge_messages') {
      lines.push('• **Purge Messages**: Up to ' + args.amount + ' message(s)');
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
      const isVoice = args.channelType?.toLowerCase() === 'voice';
      const category = message.channel.parent;
      for (let i = 1; i <= count; i++) {
        const name = count === 1 ? args.prefix : args.prefix + '-' + i;
        const ch = await message.guild.channels.create({
          name,
          type: isVoice ? ChannelType.GuildVoice : ChannelType.GuildText,
          parent: category ? category.id : null,
        });
        results.push('✅ Created ' + (isVoice ? '🔊' : '#') + ch.name);
      }
    }

    if (call.name === 'delete_channels') {
      const prefix = args.prefix.toLowerCase();
      const channels = message.guild.channels.cache.filter((c) =>
        c.name.toLowerCase().startsWith(prefix)
      );
      if (channels.size === 0) {
        results.push('❌ No channels found starting with "' + args.prefix + '"');
      } else {
        for (const [, ch] of channels) {
          const name = ch.name;
          await ch.delete();
          results.push('✅ Deleted #' + name);
        }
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
      } else {
        results.push('❌ Could not locate member "' + args.user + '", sir.');
      }
    }

    if (call.name === 'unban_user') {
      const bans = await message.guild.bans.fetch();
      const query = args.user.replace(/[<@!>]/g, '').trim().toLowerCase();
      const match = bans.find((b) => b.user.id === query || b.user.username.toLowerCase().includes(query));
      if (match) {
        await message.guild.members.unban(match.user.id);
        results.push('✅ Unbanned **' + match.user.tag + '**');
      } else {
        results.push('❌ No banned user matched "' + args.user + '".');
      }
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
      const colors = { red: '#ED4245', blue: '#3498DB', green: '#57F287', yellow: '#FEE75C', purple: '#9B59B6' };
      const role = await message.guild.roles.create({
        name: args.name,
        color: args.color ? colors[args.color.toLowerCase()] || args.color : undefined,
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
  }

  return results;
}

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.content.startsWith('!ai ')) return;
  if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
    return message.reply('❌ Apologies, sir, but only Administrators are authorized to access Jarvis protocols.');
  }

  const prompt = message.content.slice(4).trim();
  if (!prompt) return;
  const replyMsg = await message.reply('⚙️ Processing request, sir...');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: {
        systemInstruction:
          'You are Jarvis, an intelligent, composed, and slightly witty British AI butler managing a Discord server. Address the user politely (e.g., "sir"), keep answers concise and helpful, and execute your available tools whenever asked to manage channels, roles, messages, or members.',
        tools: [{ functionDeclarations: toolDeclarations }],
      },
    });

    if (response.functionCalls && response.functionCalls.length > 0) {
      const needsConfirmation = response.functionCalls.some((c) => DANGEROUS_TOOLS.has(c.name));

      if (needsConfirmation) {
        const preview = await buildPreview(message.guild, response.functionCalls);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('confirm_action').setLabel('Confirm').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cancel_action').setLabel('Cancel').setStyle(ButtonStyle.Danger)
        );

        await replyMsg.edit({
          content: '⚠️ **Confirmation Required, sir.** I am prepared to execute:\n' + preview + '\n\n*Please confirm within 30 seconds.*',
          components: [row],
        });

        try {
          const interaction = await replyMsg.awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (i) => i.user.id === message.author.id,
            time: 30000,
          });

          if (interaction.customId === 'cancel_action') {
            return await interaction.update({ content: '🛑 **Action aborted, sir.** Nothing was changed.', components: [] });
          }

          await interaction.update({ content: '⚙️ **Executing confirmed protocols, sir...**', components: [] });
          const results = await executeTools(message, replyMsg, response.functionCalls);
          await replyMsg.edit({ content: '⚙️ **Right away, sir.**\n' + results.join('\n'), components: [] });
        } catch {
          await replyMsg.edit({ content: '⏱️ **Confirmation timed out, sir.** Action cancelled for safety.', components: [] });
        }
      } else {
        const results = await executeTools(message, replyMsg, response.functionCalls);
        await replyMsg.edit('⚙️ **Right away, sir.**\n' + results.join('\n'));
      }
    } else {
      await replyMsg.edit('⚙️ ' + response.text);
    }
  } catch (err) {
    console.error(err);
    await replyMsg.edit('❌ Apologies, sir—I encountered a system fault: "' + err.message + '"');
  }
});

client.once('ready', () => {
  console.log('Jarvis online as ' + client.user.tag + '!');
});

client.login(process.env.DISCORD_TOKEN);
