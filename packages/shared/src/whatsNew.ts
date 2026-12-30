// "What's new". Every app (desktop, web, phones) carries these notes in its
// build. On start it compares the newest one it has with the newest one this device has shown:
// newer notes show once, then the device remembers. Brand-new accounts don't get them (the welcome
// flow is their introduction). Settings → About → What's new shows them again.
//
// Each release adds an entry at the TOP (newest first): plain words, what people can do now, not
// how it was built. Items can be limited to some apps (`on`); an entry with nothing for an app
// doesn't show there.

export type WhatsNewApp = 'desktop' | 'web' | 'phone'
export type WhatsNewItem = { title: string; text: string; on?: WhatsNewApp[] }
export type WhatsNewEntry = { version: string; date: string; headline: string; items: WhatsNewItem[] }

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    version: '1.1.1',
    date: '2026-12-30',
    headline: 'Campfire for any group of friends',
    items: [
      {
        title: 'Play without a constellation',
        text: 'Campfire has its own page now, with every campaign you run or play in. Start one for just your party and Glofly makes the group chat for you. It’s the Campfire button above your chats.',
        on: ['desktop', 'web']
      },
      {
        title: 'Play without a constellation',
        text: 'Every campaign you run or play in is under Friends → Campfire. Start one for just your party and Glofly makes the group chat for you.',
        on: ['phone']
      },
      {
        title: 'One link to join your game',
        text: 'Invite players with a single link. Someone new to Glofly can sign up and land right in your campaign, ready to make a character. You choose how long the link works and how many people can use it.',
        on: ['desktop', 'web']
      },
      {
        title: 'One link to join your game',
        text: 'Invite players with a single link, or show a QR code when you’re at the same table. Someone new to Glofly can sign up and land right in your campaign, ready to make a character.',
        on: ['phone']
      },
      {
        title: 'Prep alone, then start the session',
        text: 'Game masters can open the table without a call to get the maps ready. When it’s time to play, Start session brings everyone together.'
      }
    ]
  },
  {
    version: '1.1.0',
    date: '2026-12-23',
    headline: 'Glofly’s biggest update yet',
    items: [
      {
        title: 'Campfire: see what your character sees',
        text: 'Maps can have walls, doors, windows and lights. Carry a torch into the dark, use your darkvision, open the door next to you, and find out what’s behind it when you get there.'
      },
      {
        title: 'Listen together',
        text: 'Start a shared music queue in any call from YouTube or SoundCloud. Everyone hears the same song at the same moment and can add the next one.'
      },
      {
        title: 'Faster turns',
        text: 'Your attacks and skills sit in one bar under the map. Press 1 to 9, turn on advantage, or make a macro that rolls everything at once.',
        on: ['desktop', 'web']
      },
      {
        title: 'Faster turns',
        text: 'Your attacks, skills and pinned macros sit right under the map, with advantage and disadvantage one tap away.',
        on: ['phone']
      },
      {
        title: 'Familiars, summons and opportunity attacks',
        text: 'Call a creature to your side and play it yourself. When an enemy walks out of your reach, Campfire asks whether you want to strike.'
      },
      {
        title: 'Run your game from your phone',
        text: 'Game masters get a full GM screen: start fights, apply damage, add and play monsters, switch scenes, and set the mood with music and a sound board.',
        on: ['phone']
      },
      {
        title: 'Bring your maps',
        text: 'Import maps from Dungeondraft and other map apps with their walls, doors and lights already in place. Reveal a whole room in one click.',
        on: ['desktop', 'web']
      },
      {
        title: 'Rollable tables',
        text: 'Roll for treasure, weather or trouble. An encounter can put its monsters straight on the map, your homebrew ones included.',
        on: ['desktop', 'web']
      },
      {
        title: 'Keep your campaign safe',
        text: 'Save a backup to your computer, bring it back whenever you like, or copy a campaign or a scene to start from.',
        on: ['desktop', 'web']
      },
      {
        title: 'Lulla-bye, a softer way out',
        text: 'Logging off now has a sound to match Lullaby. Good-night and Bye-bye are new too, and the old Good-bye is still there, all in Settings → General → Sounds.',
        on: ['desktop', 'web']
      },
      {
        title: 'Characters from a PDF',
        text: 'Pick a filled-in 5e character sheet PDF on your phone and Campfire makes the character.',
        on: ['phone']
      }
    ]
  },
  {
    version: '1.0.3',
    date: '2026-12-21',
    headline: 'A livelier demo',
    items: [
      {
        title: 'Try the demo, now with a watch party',
        text: 'The demo’s friends chat on their own, Jordan hosts a watch party in the Lounge, and each thing to try has a Take me there button. Engineers can open Behind the scenes to watch the live connection at work.',
        on: ['desktop', 'web']
      }
    ]
  },
  {
    version: '1.0.2',
    date: '2026-12-19',
    headline: 'A softer hello',
    items: [
      {
        title: 'Lullaby, the new login sound',
        text: 'Glofly now greets you with Lullaby: a soft, breathy “Glo-fly” over a warm chord. Prefer the old one? Duskwing is still in Settings → Notifications & sounds.',
        on: ['desktop', 'web']
      }
    ]
  },
  {
    version: '1.0.1',
    date: '2026-12-18',
    headline: 'Tidier trails, Discord voice messages, and a demo',
    items: [
      {
        title: 'Trails, tidied up',
        text: 'An open trail no longer hides under the window buttons, “Start a trail” is an icon like the other message buttons, and the message buttons now sit right next to the name and time. Messages from Discord show their Discord author in trails too.',
        on: ['desktop', 'web']
      },
      {
        title: 'Stop following a trail from the sidebar',
        text: 'Hover a trail under its nebula and press × to stop following it and hide it from the sidebar.',
        on: ['desktop', 'web']
      },
      {
        title: 'Voice messages across the Discord bridge',
        text: 'Voice messages now cross the Discord bridge both ways, and play with their waveform on each side.'
      },
      {
        title: 'Try the demo',
        text: 'Friends who want a look before signing up can press Try the demo on glofly.app for a private sample of Glofly that cleans itself up after a day.',
        on: ['desktop', 'web']
      }
    ]
  },
  {
    // Every app. Desktop/web also get 0.12.4's notes under it; phones 0.12.3's if they missed them.
    version: '1.0.0',
    date: '2026-12-17',
    headline: 'Glofly 1.0',
    items: [
      {
        title: 'Glofly is 1.0',
        text: 'Glofly is now 1.0, on Windows, Mac, iPhone, iPad, Android and in your browser. Thanks for helping test it along the way.'
      },
      {
        title: 'Everything in 1.0',
        text: 'Chats, groups and calls with video and screen sharing. Constellations for your communities, with nebulas, threads, forums and stages. Watch together, Campfire for your 5e games, profiles with what you’re playing, and the Discord bridge. All free, on every device.'
      },
      {
        title: 'Discord names in notifications',
        text: 'Notifications for messages from a Discord-bridged nebula now show who sent them, like any other message, instead of “Discord”.',
        on: ['phone']
      }
    ]
  },
  {
    // desktop/web.
    version: '0.12.4',
    date: '2026-11-30',
    headline: 'Your folders, in the sidebar too',
    items: [
      {
        title: 'Folders in the sidebar',
        text: 'Constellations you’ve put in a folder now sit in that folder in the sidebar’s Constellations row too. Click the folder to open it right there.',
        on: ['desktop', 'web']
      }
    ]
  },
  {
    // Phones only (over the air): the Constellations side reorganized.
    version: '0.12.3',
    date: '2026-11-28',
    headline: 'Constellations, tidied up',
    items: [
      {
        title: 'Straight to your constellation',
        text: 'The Constellations tab opens the constellation you were last in, with all of yours in a row at the top. Explore (the compass) has joining, creating and the directory.',
        on: ['phone']
      },
      {
        title: 'Your chats from anywhere',
        text: 'Tap the firefly at the bottom to see your Glofly chats and reply without leaving Constellations. Open Glofly, or the firefly at the top, takes you back.',
        on: ['phone']
      },
      {
        title: 'Activity',
        text: 'Mentions, replies and events now live under Activity (the bell).',
        on: ['phone']
      },
      {
        title: 'Smoother trips',
        text: 'Going back to Glofly now closes the night into the button you tapped, and your chats slide up from the firefly.',
        on: ['phone']
      }
    ]
  },
  {
    // The same notes as 0.12.1 shown again, with the Discord bridge up front as the
    // headline feature. Desktop/web polish + the cleaner phone layout, on top of 0.12.0's notes.
    version: '0.12.2',
    date: '2026-11-28',
    headline: 'Bring your Discord community to Glofly',
    items: [
      {
        title: 'New: the Discord bridge',
        text: 'Connect your Discord server to your constellation and talk across both. Messages, pictures and files flow both ways between Discord channels and your nebulas, so nobody has to switch apps. Setup takes a few clicks: Glofly matches channels to nebulas with the same name, new Discord channels bridge themselves, and you can see who’s hanging out in Discord voice right from Glofly. Set it up in Constellation settings → Discord bridge on your computer or at chat.glofly.app.'
      },
      {
        title: 'Bring your FiveM and RedM communities',
        text: 'Glofly works with FiveM and RedM: share a cfx.re join link and it shows as a card that takes people to your server, and the Glofly Whitelist resource lets your constellation decide who can join it. Bring your community over!'
      },
      {
        title: 'Your constellations, one click away',
        text: 'Under Constellations in the sidebar, each constellation you’re in is a little bubble. Click one for its nebulas, then click a nebula to read and reply right beside the list. Bubbles hop when there’s something new. Right-click one to pin it to the front.',
        on: ['desktop', 'web']
      },
      {
        title: 'Drag a nebula to pin it',
        text: 'Open a constellation in the dock at the bottom and drag one of its nebulas onto the sidebar. It lands in Pinned.',
        on: ['desktop', 'web']
      },
      {
        title: 'Tabs in your color',
        text: 'The tab you’re on in the sidebar now takes your theme’s color and slides when you switch.',
        on: ['desktop', 'web']
      },
      {
        title: 'Discord messages in the dock',
        text: 'Messages from a bridged Discord server show who wrote them, with their Discord picture, in the dock’s little chats too.',
        on: ['desktop', 'web']
      },
      {
        title: 'A floating dock',
        text: 'The tabs at the bottom float now and take your theme’s colors. Hold Constellations (or swipe up on it) for your nebula dock, like before.',
        on: ['phone']
      },
      {
        title: 'Filters in Chats',
        text: 'Tap All, Unread, Friends, Groups or Nebulas at the top of Chats to narrow the list. New chat is the pencil next to search.',
        on: ['phone']
      },
      {
        title: 'Groups and nebulas live in Friends',
        text: 'The Friends tab switches between Friends, Groups and Constellations. Constellations shows the nebulas with something new for you, and you can reply right there.',
        on: ['phone']
      },
      {
        title: 'Fresh constellation cards',
        text: 'Each card glows in its constellation’s color, shows your role next to its name, and has quick ways into a mention or the voice nebula people are in.',
        on: ['phone']
      }
    ]
  },
  {
    // 0.12.0 (the visual overhaul) also carries the Discord bridge round that was going to be 0.11.5.
    version: '0.12.0',
    date: '2026-11-28',
    headline: 'A fresh look, and a friendlier Discord bridge',
    items: [
      {
        title: 'A tidier sidebar',
        text: 'Friends, Groups and Constellations are tabs at the top now. Your chats sit in Pinned, Constellations and Chats: click a section’s name to fold it, or ⋯ to hide it. Nebulas with news (or just your mentions) show right there and open in the main app.',
        on: ['desktop', 'web']
      },
      {
        title: 'Folders for your constellations',
        text: 'Drag constellations on the left to put them in any order, and drop one on another to make a folder. Right-click a folder to rename it, color it, mute it or mark it all read. Same order and folders on every device.'
      },
      {
        title: 'Pick a Constellations look',
        text: 'Settings → Appearance → Constellations look: Ember night (the original), Night Glow, Night Glow Galaxy or Daylight. The constellation banner in the sidebar is calmer in all of them.',
        on: ['desktop', 'web']
      },
      {
        title: 'Manage and You',
        text: 'In a constellation, the Manage button (Options if you can’t change things) opens everything for it, settings first. You opens your own settings. The orange Glofly takes you home.'
      },
      {
        title: 'Chats without bubbles',
        text: 'Messages now line up on the left with each person’s picture and name. Prefer a softer look? Settings → Appearance → Chat style → Moments.',
        on: ['phone']
      },
      {
        title: 'Fits small windows',
        text: 'Profile cards and big windows like Settings never run off the bottom of a short window any more.',
        on: ['desktop', 'web']
      },
      {
        title: 'Clear a chat, just for you',
        text: 'Open a chat’s ⋯ menu and pick Clear chat to start it fresh on all your devices. Nothing is deleted: everyone else still sees every message, and new messages show up as usual. Changed your mind? Tap Undo right after.'
      },
      {
        title: 'New Discord channels bridge themselves',
        text: 'Make a channel in your Discord server and Glofly bridges it with the nebula that has the same name. If there isn’t one, people who manage the bridge are asked whether to make a nebula for it or pair it by hand. Private Discord channels are never bridged this way. Turn it off in Constellation settings → Discord bridge.',
        on: ['desktop', 'web']
      },
      {
        title: 'Set up the Discord bridge in one go',
        text: 'Right after the Glofly Bridge bot joins your Discord server, Glofly asks which channels go with which nebulas. Same-name ones are matched for you, and you can make a new nebula for any Discord channel on the spot.',
        on: ['desktop', 'web']
      },
      {
        title: 'Who’s in voice, on both sides',
        text: 'Pair a Discord voice channel with a voice nebula to see who’s hanging out over there, right under the nebula. Discord sees who’s in the nebula too. No sound crosses over.'
      },
      {
        title: 'Your photo and pictures in Discord',
        text: 'Messages you send into a bridged nebula now show in Discord with your profile photo, and pictures arrive as real pictures instead of a note to open Glofly.'
      }
    ]
  },
  {
    version: '0.11.4',
    date: '2026-11-24',
    headline: 'See what you’re playing, and better fights on phones',
    items: [
      {
        title: 'See what you’re playing',
        text: 'Your game now shows under your name, just like friends see it. Tap it to check what they see, turn sharing off, or tell us if Glofly picked the wrong game.'
      },
      {
        title: 'Attack from your phone',
        text: 'In Campfire, tap a weapon, then the creature you want to hit. Rings show how far it reaches, and it only rolls if the target is in range. Bows show how many arrows you have left.',
        on: ['phone']
      },
      {
        title: 'Hide and show creatures',
        text: 'Game masters can pick a creature on the map and hide it from players, or show it again, right from the phone.',
        on: ['phone']
      },
      {
        title: 'Three-person calls side by side',
        text: 'With three people on a video call, the tiles sit side by side instead of stacked, so nobody gets squished.',
        on: ['phone']
      },
      {
        title: 'Faster GIFs',
        text: 'Popular GIFs and searches load quicker.'
      }
    ]
  },
  {
    version: '0.11.3',
    date: '2026-11-12',
    headline: 'Campfire got a lot better at fights',
    items: [
      {
        title: 'Attack the way you’d expect',
        text: 'Click a weapon, then the creature you want to hit. A box around you shows how far you reach, anything out of range fades, and it only rolls if they’re close enough. Bows past their normal range roll with disadvantage.',
        on: ['desktop', 'web']
      },
      {
        title: 'Roll your own initiative',
        text: 'When the game master starts a fight, monsters roll right away and you get a “Roll for initiative!” prompt. The turn order starts once everyone has rolled.'
      },
      {
        title: 'Starting gear by class',
        text: 'New characters pick their class’s starting equipment (or take the gold and shop for it), with a green “Added” on everything you’ve picked. The builder also tells you what’s left before Next.'
      },
      {
        title: 'Two hands, arrows and shields',
        text: 'Longswords and other versatile weapons have a two-handed attack. Bows and crossbows use up arrows and bolts from your pack, and two-handed weapons ask you to put the shield away first.'
      },
      {
        title: 'Smoother tokens',
        text: 'Tokens follow your mouse exactly and glide into place. Ctrl+Z puts back a move you didn’t mean.',
        on: ['desktop', 'web']
      },
      {
        title: 'For game masters',
        text: 'Hide or show a creature from its card (or press H), see every hidden creature in the Hidden menu, and choose whether to reveal hidden monsters when you roll initiative. Campaigns can be deleted from the campaign hub, and the roll history goes back much further.',
        on: ['desktop', 'web']
      }
    ]
  }
]

/** -1, 0 or 1, comparing "0.11.3"-style versions number by number. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  return 0
}

/** The newest notes this app carries (what a device has "seen" once it's shown them). */
export const latestWhatsNew = (): string | null => WHATS_NEW[0]?.version ?? null

/**
 * The notes to show for this app: newer than `seen` (at most three releases, newest first, only
 * the items for this app). `seen` null (a device that's never shown any): just the newest.
 */
export function whatsNewFor(app: WhatsNewApp, seen: string | null, notes: readonly WhatsNewEntry[] = WHATS_NEW): WhatsNewEntry[] {
  const fresh = seen ? notes.filter((n) => compareVersions(n.version, seen) > 0) : notes.slice(0, 1)
  return fresh
    .slice(0, 3)
    .map((n) => ({ ...n, items: n.items.filter((i) => !i.on || i.on.includes(app)) }))
    .filter((n) => n.items.length > 0)
}
