// The games shown on the game-selection screen, grouped by the ball each is
// meant to be played with. "Coming soon" placeholders are replaced by real
// games as they're built.

/** The menu's sections, in order: which ball the games in each are played with. */
export const BALL_GROUPS = [
  { id: 'any', name: 'Any ball', description: 'Throw whatever you have: a soft ball, a tennis ball, a beanbag.' },
  { id: 'batting', name: 'Baseball: batting', description: 'Hit a baseball off a tee or a pitching machine into the screen.' },
  { id: 'throwing', name: 'Baseball: throwing', description: 'Throw a baseball at the screen: field and pitch.' },
  { id: 'soccer', name: 'Soccer ball', description: 'Kick a soccer ball at the screen.' },
  { id: 'check', name: 'Checking the cameras', description: 'Any ball.' },
];

/** @type {{id: string, name: string, description: string, available: boolean, ball: string}[]} */
export const GAMES = [
  { id: 'target-practice', name: 'Target Practice', description: 'Hit the targets as they appear.', available: true, ball: 'any' },
  { id: 'balloon-pop', name: 'Balloon Pop', description: 'Pop the balloons before they float away.', available: true, ball: 'any' },
  { id: 'brick-breaker', name: 'Brick Breaker', description: 'Smash every brick on the wall.', available: true, ball: 'any' },
  { id: 'castle-crash', name: 'Castle Crash', description: 'Throw boulders at the goblins’ forts and knock them down.', available: true, ball: 'any' },
  { id: 'demolition-day', name: 'Demolition Day', description: 'Flatten the block, then move on to the next level.', available: true, ball: 'any' },
  { id: 'dunk-the-clown', name: 'Dunk the Clown', description: 'Hit the bullseye and dunk the clowns.', available: true, ball: 'any' },
  { id: 'gap-shot', name: 'Batter Up', description: 'Bat for the Rattlers: hit it where the fielders aren’t.', available: true, ball: 'batting' },
  { id: 'batting-practice', name: 'Batting Practice', description: 'Hit off the machine: exit velo, launch angle and distance for every swing.', available: true, ball: 'batting' },
  { id: 'launch-lab', name: 'Launch Lab', description: 'Hit it at the launch angle the situation calls for.', available: true, ball: 'batting' },
  { id: 'around-the-world', name: 'Around the World', description: 'Hit it where it’s called: left-centre, centre or right-centre.', available: true, ball: 'batting' },
  { id: 'mind-the-kittens', name: 'Mind the Kittens', description: 'Read the kittens’ defence and hit it where they aren’t.', available: true, ball: 'batting' },
  { id: 'distance-climber', name: 'Distance Climber', description: 'Hit it farther every time: one short or foul and the climb is over.', available: true, ball: 'batting' },
  { id: 'bumper-blast', name: 'Bumper Blast', description: 'Hit it into a pinball world: bounce off bumpers, grab stars and hit the jackpot!', available: true, ball: 'batting' },
  { id: 'fielders-choice', name: 'Fielder’s Choice', description: 'Play the field: make the right throw before the runner gets there.', available: true, ball: 'throwing' },
  { id: 'strike-zone', name: 'Strike Zone', description: 'Pitch an inning: paint the corners and get three outs.', available: true, ball: 'throwing' },
  { id: 'golden-boot', name: 'Golden Boot', description: 'Take ten penalties. Beat the keeper.', available: true, ball: 'soccer' },
  { id: 'ball-test', name: 'Ball Test', description: 'Check that throws are being detected.', available: true, ball: 'check' },
];

/** The menu's sections that have games, each with its games in menu order. */
export function gamesByBall() {
  return BALL_GROUPS
    .map((group) => ({ ...group, games: GAMES.filter((game) => game.ball === group.id) }))
    .filter((group) => group.games.length > 0);
}
