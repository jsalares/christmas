// Funny lines shown on the match-result splash. {winner} / {loser} are replaced with team names.
export const LINES = {
  cornhole: [
    '{winner} just bagged the win!',
    '{loser} is going home with a sack of coal.',
    "Cornhole? More like {winner}'s hole-in-one.",
    "{winner} had the touch of Santa's elves.",
    "{loser}'s bags went down the chimney… just not the right one.",
    'Swish! {winner} sinks another.',
    '{winner} is on a roll. Well, a toss.',
    "{loser} might want to check their aim before New Year's.",
    'That was some sack-tossing worthy of the North Pole!',
    '{winner} sleighed it.',
  ],
  jenga: [
    "{loser} just got Jenga'd!",
    'Timber! {loser} brought the house down.',
    '{winner} had nerves of steel and hands of an angel.',
    "{loser}'s tower fell faster than holiday diets.",
    'Steady hands win prizes. Well done, {winner}!',
    'That tower was shakier than the eggnog after round three.',
    "{winner} builds better than Santa's workshop.",
    '{loser} pulled the wrong block, and Christmas came crashing down.',
    'Gravity: 1, {loser}: 0.',
    '{winner} kept it standing like a Christmas tree in a storm.',
  ],
  connect4: [
    'Four in a row! {winner} connects the dots.',
    '{loser} never saw it coming… diagonally.',
    '{winner} just played four Christmas carols in a row.',
    "That's a connect-four-midable win for {winner}!",
    '{loser} got boxed in like a gift under the tree.',
    '{winner} saw the whole board like Santa sees naughty and nice.',
    "Drop it like it's hot: {winner} takes it.",
    '{loser} is still looking for their fourth piece.',
    "Line 'em up, knock 'em down. {winner} wins!",
    "{winner}'s strategy: pure Christmas magic.",
  ],
  putting: [
    'Hole in one? More like hole in fun for {winner}!',
    "{winner} putts like they've been practising all December.",
    '{loser} lipped out of the holidays.',
    'Fore! {winner} takes the green.',
    "{loser}'s ball is still rolling somewhere near the punch bowl.",
    '{winner} putted like a pro, or at least a jolly elf.',
    'Tee-rrific win for {winner}!',
    '{loser} needs a caddie and a candy cane.',
    'That putt was smoother than Bing Crosby.',
    '{winner} sank it. {loser} sank into the couch.',
  ],
  tie: [
    'Too close to call! Everyone gets a candy cane.',
    'A tie! Peace on earth, goodwill to both teams.',
    'Deadlocked like tangled Christmas lights.',
  ],
  lead: [
    'New leader! {winner} takes the top of the tree.',
    '{winner} is climbing faster than a reindeer on takeoff!',
    'The race is ON. {winner} jumps ahead!',
  ],
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const fill = (line, winner, loser) =>
  line.replaceAll('{winner}', winner ?? '').replaceAll('{loser}', loser ?? '');

export function resultLine(station, result, winnerName, loserName) {
  if (result === 'tie') return pick(LINES.tie);
  return fill(pick(LINES[station] ?? LINES.cornhole), winnerName, loserName);
}

export function leadLine(leaderName) {
  return fill(pick(LINES.lead), leaderName, '');
}
