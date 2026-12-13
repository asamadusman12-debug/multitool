require('dotenv').config();
const express = require('express');
const { Client, GatewayIntentBits, ChannelType } = require('discord.js');
const { GoogleGenAI, Type } = require('@google/genai');

// 1. Mini web server to keep the bot awake 24/7 on Render
const app = express();
app.get('/', (req, res) => res.send('multitool bot is online!'));
app.listen(process.env.PORT || 3000, () => console.log('Keep-alive server running'));

// 2. Setup Discord Client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

// 3. Setup Google Gemini AI
const ai = new GoogleGenAI({});

const toolDeclarations = [
  {
    name: 'create_channels',
    description: 'Create multiple text channels in the current category',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: 'Channel name prefix, e.g. staff' },
        count: { type: Type.INTEGER, description: 'Number of channels to create' },
      },
      required: ['prefix', 'count'],
    },
  },
  {
    name: 'delete_channels',
    description: 'Delete text channels matching a prefix',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prefix: { type: Type.STRING, description: 'Prefix of channels to delete' },
      },
      required: ['prefix'],
    },
  },
  {
    name: 'find_member',
    description: 'Search for a banned user by username to get their User ID and unban them',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Username to search for' },
      },
      required: ['query'],
    },
  },
  {
    name: 'unban_user',
    description: 'Unban a user using their numeric Discord User ID',
    parameters: {
      type: Type.OBJECT,
      properties: {
        userId: { type: Type.STRING, description: 'The numeric Discord User ID' },
      },
      required: ['userId'],
    },
  },
];

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.content.startsWith('!ai ')) return;

  // Only allow server Administrators to use !ai commands
  if (!message.member.permissions.has('Administrator')) {
    return message.reply('❌ Only Administrators can use `!ai`.');
  }

  const prompt = message.content.slice(4).trim();
  const replyMsg = await message.reply('🤖 Thinking...');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a helpful Discord server assistant named multitool. Use your tools to manage channels or unban users when requested. If asked to unban someone by username rather than ID, call find_member first.',
        tools: [{ functionDeclarations: toolDeclarations }],
      },
    });

    if (response.functionCalls && response.functionCalls.length > 0) {
      for (const call of response.functionCalls) {
        const args = call.args;

        if (call.name === 'create_channels') {
          const category = message.channel.parent;
          const categoryName = category ? category.name : 'this server';
          const created = [];

          for (let i = 1; i <= args.count; i++) {
            const ch = await message.guild.channels.create({
              name: `${args.prefix}-${i}`,
              type: ChannelType.GuildText,
              parent: category ? category.id : null,
            });
            created.push(`made #${ch.name}`);
          }

          await replyMsg.edit(
            `🤖 I have created ${args.count} new text channels in the '${categoryName}' category as requested.\n✅ ${created.join(' • ')}`
          );
        }

        if (call.name === 'delete_channels') {
          const channels = message.guild.channels.cache.filter((c) =>
            c.name.startsWith(args.prefix)
          );
          const deleted = [];

          for (const [, ch] of channels) {
            deleted.push(`deleted #${ch.name}`);
            await ch.delete();
          }

          await replyMsg.edit(
            `🤖 I have deleted the ${deleted.length} ${args.prefix} channels as requested.\n✅ ${deleted.join(' • ')}`
          );
        }

        if (call.name === 'find_member') {
          const bans = await message.guild.bans.fetch();
          const cleanQuery = args.query.replace('@', '').toLowerCase();
          const match = bans.find((b) => b.user.username.toLowerCase().includes(cleanQuery));

          if (match) {
            await message.guild.members.unban(match.user.id);
            await replyMsg.edit(`🤖 ✅ Unbanned **${match.user.username}** (\`${match.user.id}\`).`);
          } else {
            await replyMsg.edit(
              `🤖 I could not find a member or user named '${cleanQuery}' on the server. Please provide the correct User ID for the unban command.\n❌ no member fits "${cleanQuery}". Use find_member and pass the id`
            );
          }
        }

        if (call.name === 'unban_user') {
          try {
            await message.guild.members.unban(args.userId);
            await replyMsg.edit(`🤖 ✅ Unbanned user ID \`${args.userId}\`.`);
          } catch {
            await replyMsg.edit(
              `🤖 ❌ Could not unban \`${args.userId}\`. Please provide a valid numeric User ID.`
            );
          }
        }
      }
    } else {
      await replyMsg.edit(`🤖 ${response.text}`);
    }
  } catch (err) {
    console.error(err);
    await replyMsg.edit('❌ An error occurred while processing your request.');
  }
});

client.once('ready', () => {
  console.log(`Logged in as ${client.user.tag}!`);
});

client.login(process.env.DISCORD_TOKEN);
