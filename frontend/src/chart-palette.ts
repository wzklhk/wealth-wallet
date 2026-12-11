export function chartPalette(dark: boolean) {
  return dark ? {
    colors: ['#ebc477', '#83c8aa', '#df8c75', '#87bcd5', '#cd9ec2', '#c4c79a', '#a4a5ae'],
    text: '#bdb09e', line: '#3b342a', surface: '#1a1815', area: '#ebc47724',
  } : {
    colors: ['#996b1d', '#297b63', '#ae523e', '#356f98', '#925984', '#6e712f', '#646979'],
    text: '#685d4d', line: '#ded3c0', surface: '#fffcf5', area: '#996b1d20',
  }
}
